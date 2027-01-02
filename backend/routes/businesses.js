/**
 * Business Routes
 *
 * CRUD for business profiles, locations, hours, catalog, pages & blocks.
 * Mount at: app.use('/api/businesses', require('./routes/businesses'));
 *
 * Endpoints:
 *   POST   /                                          — Create business
 *   POST   /create-full                               — Create business + location + hours atomically
 *   GET    /my-businesses                             — List my businesses
 *   GET    /:businessId                               — Get business (public or admin)
 *   GET    /:businessId/dashboard                     — Dashboard aggregate
 *   PATCH  /:businessId                               — Update profile
 *   DELETE /:businessId                               — Delete business (owner only)
 *
 *   POST   /:businessId/validate-address               — Validate business address (decision engine)
 *   POST   /:businessId/locations                     — Add location (with decision engine)
 *   GET    /:businessId/locations                     — List locations
 *   PATCH  /:businessId/locations/:locationId         — Update location
 *   DELETE /:businessId/locations/:locationId         — Delete location
 *   POST   /:businessId/mailing-address               — Set business mailing address
 *
 *   PUT    /:businessId/locations/:locationId/hours   — Set weekly hours (bulk)
 *   GET    /:businessId/locations/:locationId/hours   — Get weekly hours
 *   POST   /:businessId/locations/:locationId/special-hours — Add special hours
 *   GET    /:businessId/locations/:locationId/special-hours — List special hours
 *   DELETE /:businessId/locations/:locationId/special-hours/:shId — Delete special hours
 *
 *   POST   /:businessId/catalog/categories            — Create category
 *   GET    /:businessId/catalog/categories            — List categories
 *   PATCH  /:businessId/catalog/categories/:catId     — Update category
 *   DELETE /:businessId/catalog/categories/:catId     — Delete category
 *   POST   /:businessId/catalog/items                 — Create catalog item
 *   GET    /:businessId/catalog/items                 — List catalog items
 *   PATCH  /:businessId/catalog/items/:itemId         — Update catalog item
 *   DELETE /:businessId/catalog/items/:itemId         — Delete catalog item
 *
 *   POST   /:businessId/pages                         — Create page
 *   GET    /:businessId/pages                         — List pages
 *   PATCH  /:businessId/pages/:pageId                 — Update page meta
 *   DELETE /:businessId/pages/:pageId                 — Delete page
 *   GET    /:businessId/pages/:pageId/blocks          — Get blocks (draft or published)
 *   PUT    /:businessId/pages/:pageId/blocks          — Save draft blocks
 *   POST   /:businessId/pages/:pageId/publish         — Publish draft
 *   GET    /:businessId/pages/:pageId/revisions       — List revisions
 *   POST   /:businessId/pages/:pageId/revisions/:rev/restore — Restore revision to draft
 *
 *   GET    /:businessId/catalog/items/:itemId         — One catalog item, archived or not
 *   POST   /:businessId/catalog/items/reorder         — Bulk reorder catalog items
 *   POST   /:businessId/catalog/items/bulk            — One change to many catalog items
 *
 *   GET    /:businessId/private                       — Get sensitive business data (owner)
 *   PATCH  /:businessId/private                       — Update sensitive business data (owner)
 *
 *   GET    /public/:username                          — Public business profile (no auth)
 */

const { createHash, randomUUID } = require('node:crypto');
const express = require('express');
const router = express.Router();
const supabaseAdmin = require('../config/supabaseAdmin');
// Bills from business invoices in the payer's Mail (Mail tab, SRV-7).
const verifyToken = require('../middleware/verifyToken');
const optionalAuth = require('../middleware/optionalAuth');
const validate = require('../middleware/validate');
const Joi = require('joi');
const logger = require('../utils/logger');
const { inWords } = require('../utils/inWords');
const { geocodeAddress } = require('../utils/geocoding');
const { businessesByText } = require('../services/businessDiscovery/textSearch');
const { businessMapOn } = require('../services/businessMap/on');
const { timezoneFromCoordinates, validTimezone } = require('../utils/timezone');
const {
  validateBusinessAddress, verifiedNameTakenAtOwnLocations, PUBLIC_LOCATION_COLUMNS, toPublicBusinessLocation,
} = require('../services/businessAddressService');
const { sameBusinessName } = require('../utils/businessNameMatch');
const { hidesAddress, intentOf, visibilityChange, nearbyPoint, settleMainLocation } = require('../services/businessLocations');
const { weeklyHoursProblem, specialDayProblem, datesBetween, publicHours, MAX_TIMES_A_DAY, MAX_SPECIAL_DAYS } = require('../services/scheduling/businessHours');
const { computeAddressHash } = require('../utils/normalizeAddress');
const { isPublicStorageUrl } = require('../services/s3Service');
const { POST_READ_SELECT, readablePosts, postScopeAccess } = require('../services/pulse/readAccess');
const { actingForBusiness } = require('../services/businessActing');
const { isFeatureEnabled } = require('../services/featureFlagService');
const businessPulseReplies = require('../services/businessPulseReplies');
const rateLimit = require('express-rate-limit');
const {
  checkBusinessPermission,
  hasPermission,
  getUserAccess,
  getBusinessPrimaryOwnerId,
  getBusinessPayoutAccount,
  writeAuditLog,
  BUSINESS_ROLE_RANK,
} = require('../utils/businessPermissions');
const { RESERVED_USERNAMES, ENTITY_TYPES, VERIFICATION_STATUSES, pointOf } = require('../utils/businessConstants');
const { applyEntityTypeSideEffects } = require('../services/businessEntityService');
const stripeService = require('../stripe/stripeService');
const payoutSetup = require('../services/payoutSetup');
const { calculateAndStoreCompleteness, calculateProfileCompleteness } = require('../utils/businessCompleteness');
const { shouldBlockCoordinateOverwrite } = require('../utils/verifiedCoordinateGuard');
const { generateNewBusinessSignal } = require('../services/businessSignalService');
const membershipService = require('../services/businessMembershipService');
const { chosenUsernameOrNull } = require('../utils/personalUsername');
const { isUnpublishedBusiness } = require('../utils/visibilityPolicy');
const {
  internalBusinessEmail, isInternalBusinessEmail, businessContactEmail,
} = require('../services/businessClaim/internalEmail');
const { trustFor } = require('../services/businessClaim/trust');
const askForQuote = require('../services/quotes/askForQuote');
const { withoutServerKeys, teamAttributes, keepServerKeys } = require('../services/businessClaim/attributes');
const businessReviews = require('../services/businessReviews');
const { REVIEW_COLUMNS } = require('../utils/reviewColumns');
const { loadChatPeople, chatPersonRow, reviewerRow } = require('../services/chatPeople');
const businessActing = require('../services/businessActing');
const serviceBooking = require('../services/scheduling/serviceBooking');
const serviceWays = require('../services/scheduling/serviceWays');
const addOns = require('../services/scheduling/addOns');
const { businessCardExtras } = require('../services/businessMap/live');
const { schedulingOn } = require('../services/scheduling/schedulingShared');
const businessInsights = require('../services/businessInsights');
const { clientIpKey } = require('../utils/clientIpKey');
const { readerKeyOf } = require('../utils/readerKey');
const { publicServiceArea } = require('../utils/publicServiceArea');
const insightSources = require('../services/businessInsights/sources');
const { notEndedYet } = require('../utils/homeAccessPolicy');
const ownerLetter = require('../services/businessInsights/ownerLetter');
const businessPause = require('../services/ai/businessPause');


// ============ CONSTANTS ============

const VALID_BLOCK_TYPES = [
  'hero', 'text', 'gallery', 'catalog_grid', 'hours',
  'locations_map', 'cta', 'faq', 'reviews', 'embed',
  'divider', 'stats', 'team', 'contact_form', 'posts_feed',
];

const MAX_BLOCKS_PER_PAGE = 50;

const CATALOG_ITEM_KINDS = ['service', 'product', 'menu_item', 'class', 'rental', 'membership', 'donation', 'event', 'other'];
const CATALOG_ITEM_STATUSES = ['active', 'draft', 'archived'];
const PUBLIC_PAGE_ITEM_COLUMNS = 'id, name, description, kind, price_cents, price_max_cents, price_unit, duration_minutes, currency, image_url, image_file_id, is_featured, tags';
// Storefront ordering (Wave D): the catalog's ordering fields, and the dashboard's keys.
const storefrontPage = require('../services/businessCommerce/storefront');
const soldAt = require('../services/businessCommerce/soldAt');
const registerPlace = require('../services/posSync/registerPlace');
const itemBatch = require('../services/businessCommerce/batch');
const itemSaves = require('../services/businessCommerce/itemSaves');
const stockSplit = require('../services/businessCommerce/stockSplit');
// Pickup times are worked out from the opening hours: a change to them is not answered from the list kept before it.
const { forget: forgetPickupSlots } = require('../services/businessCommerce/pickupSlots');
const { pageExtras } = require('../services/businessCommerce/pageExtras');
const catalogItems = require('../services/businessCatalogItems');

const BUSINESS_LOCATION_TYPES = ['storefront', 'office', 'warehouse', 'home_based_private', 'service_area_only', 'mailing_only', 'unknown'];
const LOCATION_INTENTS = ['CUSTOMER_FACING', 'OFFICE_NOT_PUBLIC', 'WAREHOUSE', 'HOME_BASED_PRIVATE', 'SERVICE_AREA_ONLY', 'MAILING_ONLY'];

/** What an owner reads when the address check refuses a location; the apps show `error` as it is. */
const ADDRESS_REFUSALS = {
  need_suite: 'This address looks like a building with several businesses. Add your suite or unit.',
  undeliverable: "We couldn't find this address. Check the street, city and ZIP.",
  po_box: "A PO box can't be a business location. Use the street address where you work.",
  cmra_detected: "A mailbox store address can't be a business location. Use the street address where you work.",
  service_error: "We couldn't check this address right now. Try again in a minute.",
};

// A business Pantopus has verified keeps its name at its address; a second page with that name there is refused
// (businessAddressService checkConflicts). The owner of the real business may be the one refused, when someone
// else got verified first, so the sentence says where to turn.
const SUPPORT_EMAIL = process.env.SUPPORT_EMAIL || 'support@pantopus.com';
const VERIFIED_NAME_AT_ADDRESS = 'A verified business with this name is already at this address. '
  + `If it's yours, ask its owner to add you to the team, or write to ${SUPPORT_EMAIL}.`;
const ADDRESS_CONFLICT_SENTENCE = 'This address conflicts with an existing residence or location.';

/**
 * Why the address check refused a location as a conflict: 'same_name' (a verified business with this name is
 * there), 'unchecked' (a lookup failed, so nothing was decided) or 'in_use' (a home on Pantopus is there).
 */
function conflictKind(verdict) {
  const reasons = verdict?.decision?.reasons || [];
  if (reasons.includes('VERIFIED_SAME_NAME_BUSINESS')) return 'same_name';
  if (reasons.includes('household_check_unavailable') || reasons.includes('business_check_unavailable')) {
    return 'unchecked';
  }
  return 'in_use';
}

/** What an owner reads when adding or moving a location is refused as a conflict. */
function conflictSentence(verdict) {
  const kind = conflictKind(verdict);
  if (kind === 'same_name') return VERIFIED_NAME_AT_ADDRESS;
  return kind === 'unchecked' ? ADDRESS_REFUSALS.service_error : ADDRESS_CONFLICT_SENTENCE;
}

/**
 * Rate limiter: 10 one-tap service requests a person a minute. Each is a message in the business's conversation with a
 * push to its team (services/quotes/askForQuote.js sayRequest), and a different note makes a new one.
 */
const catalogRequestLimiter = rateLimit({
  windowMs: 60 * 1000,
  limit: 10,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  keyGenerator: (req) => `catalog-request-${req.user?.id || req.ip}`,
  message: { error: 'Too many requests. Please try again in a minute.', code: 'RATE_LIMITED' },
});

/** Rate limiter: 20 address validations per business per hour. */
const addressValidationLimiter = rateLimit({
  windowMs: 60 * 60 * 1000,
  limit: 20,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  keyGenerator: (req) => `biz-addr-${req.params.businessId || req.user?.id || req.ip}`,
  message: { error: 'Too many address validation requests. Please try again later.' },
});


// ============ VALIDATION SCHEMAS ============

// A business's website is a web address: only http and https links are saved (pages show it as a link). Values saved
// before this read as they are.
const websiteUrl = () => Joi.string().uri().pattern(/^https?:\/\//i);

// When a pop-up is there (businessDiscovery lists one only between the two); null clears it.
const popupWindow = () => ({ active_from: Joi.date().iso().allow(null), active_until: Joi.date().iso().allow(null) });

/** Why a pop-up's dates can't be saved, or null. One end alone is fine: it has started, or it has no end yet. */
function popupWindowProblem(from, until) {
  if (!from || !until) return null;
  const length = new Date(until).getTime() - new Date(from).getTime();
  if (length <= 0) return 'active_until must be after active_from';
  return length > 90 * 24 * 60 * 60 * 1000 ? 'Pop-up duration cannot exceed 90 days' : null;
}

const createBusinessSchema = Joi.object({
  username: Joi.string().pattern(/^[a-z0-9_]+$/).min(3).max(30).required()
    .messages({ 'string.pattern.base': 'Username may only contain lowercase letters, numbers, and underscores' }),
  name: Joi.string().min(1).max(255).required(),
  email: Joi.string().email().required(),
  business_type: Joi.string().valid(...Array.from(ENTITY_TYPES)).optional(),
  categories: Joi.array().items(Joi.string().max(50)).max(10).optional(),
  description: Joi.string().max(5000).optional().allow('', null),
  public_phone: Joi.string().max(20).optional().allow('', null),
  website: websiteUrl().max(500).optional().allow('', null),
  ...popupWindow(),
});

const updateBusinessSchema = Joi.object({
  name: Joi.string().min(1).max(255),
  business_type: Joi.string().valid(...Array.from(ENTITY_TYPES)),
  categories: Joi.array().items(Joi.string().max(50)).max(10),
  description: Joi.string().max(5000).allow('', null),
  public_email: Joi.string().email().allow('', null),
  public_phone: Joi.string().max(20).allow('', null),
  website: websiteUrl().max(500).allow('', null),
  social_links: Joi.object(),
  founded_year: Joi.number().integer().min(1800).max(2100).allow(null),
  employee_count: Joi.string().max(30).allow('', null),
  service_area: Joi.object(),
  theme: Joi.object(),
  attributes: Joi.object(),
  is_published: Joi.boolean(),
  ...popupWindow(),
  tagline: Joi.string().max(255).allow('', null),
  bio: Joi.string().max(5000).allow('', null),
}).min(1);

const updateBusinessPrivateSchema = Joi.object({
  tax_id_last4: Joi.string().trim().pattern(/^[0-9]{4}$/).allow('', null)
    .messages({
      'string.base': 'Tax ID must contain exactly the last four digits.',
      'string.pattern.base': 'Tax ID must contain exactly the last four digits.',
    }),
  support_email: Joi.string().trim().email().allow('', null)
    .messages({
      'string.base': 'Please enter a valid support email address.',
      'string.email': 'Please enter a valid support email address.',
    }),
}).unknown(true).required();

const validateAddressSchema = Joi.object({
  address: Joi.string().min(5).max(255).required(),
  address2: Joi.string().max(255).optional().allow('', null),
  city: Joi.string().min(2).max(100).required(),
  state: Joi.string().max(50).optional().allow('', null),
  zipcode: Joi.string().max(20).optional().allow('', null),
  country: Joi.string().max(50).optional(),
  place_id: Joi.string().max(255).optional().allow('', null),
  location_intent: Joi.string().valid(...LOCATION_INTENTS).optional(),
  force_manual: Joi.boolean().optional(),
});

// Where a location's point came from. Never its geocode_mode: 'verified' is the server's word, and keeps a later edit
// from moving the point.
const geocodeSource = () => ({
  geocode_provider: Joi.string().max(50).allow('', null),
  geocode_accuracy: Joi.string().max(50).allow('', null),
  geocode_place_id: Joi.string().max(255).allow('', null),
});
const serviceArea = () => Joi.object({
  radius_miles: Joi.number().min(0).max(500).optional(),
  center_lat: Joi.number().min(-90).max(90).optional(),
  center_lng: Joi.number().min(-180).max(180).optional(),
}).allow(null);

const createLocationSchema = Joi.object({
  label: Joi.string().max(100).optional(),
  is_primary: Joi.boolean().optional(),
  address: Joi.string().min(3).max(255).required(),
  address2: Joi.string().max(255).optional().allow('', null),
  city: Joi.string().min(1).max(100).required(),
  state: Joi.string().max(50).optional().allow('', null),
  zipcode: Joi.string().max(20).optional().allow('', null),
  country: Joi.string().max(50).optional(),
  latitude: Joi.number().min(-90).max(90).optional(),
  longitude: Joi.number().min(-180).max(180).optional(),
  timezone: Joi.string().max(50).optional().allow('', null),
  phone: Joi.string().max(20).optional().allow('', null),
  email: Joi.string().email().optional().allow('', null),
  location_type: Joi.string().valid(...BUSINESS_LOCATION_TYPES).optional(),
  is_customer_facing: Joi.boolean().optional(),
  location_intent: Joi.string().valid(...LOCATION_INTENTS).optional(),
  decision_id: Joi.string().uuid().optional().allow('', null),
  service_area: serviceArea().optional(),
  show_exact_location: Joi.boolean().optional(),
  place_id: Joi.string().max(255).optional().allow('', null),
  ...geocodeSource(),
});

const createMailingAddressSchema = Joi.object({
  address: Joi.string().min(3).max(255).required(),
  address2: Joi.string().max(255).optional().allow('', null),
  city: Joi.string().min(1).max(100).required(),
  state: Joi.string().max(50).required(),
  zipcode: Joi.string().max(20).required(),
  country: Joi.string().max(50).optional(),
});

const updateLocationSchema = Joi.object({
  label: Joi.string().max(100),
  is_primary: Joi.boolean(),
  address: Joi.string().min(3).max(255),
  address2: Joi.string().max(255).allow('', null),
  city: Joi.string().min(1).max(100),
  state: Joi.string().max(50).allow('', null),
  zipcode: Joi.string().max(20).allow('', null),
  country: Joi.string().max(50),
  latitude: Joi.number().min(-90).max(90),
  longitude: Joi.number().min(-180).max(180),
  timezone: Joi.string().max(50).allow('', null),
  phone: Joi.string().max(20).allow('', null),
  email: Joi.string().email().allow('', null),
  is_active: Joi.boolean(),
  location_intent: Joi.string().valid(...LOCATION_INTENTS),
  location_type: Joi.string().valid(...BUSINESS_LOCATION_TYPES),
  is_customer_facing: Joi.boolean(),
  show_exact_location: Joi.boolean(),
  service_area: serviceArea(),
  place_id: Joi.string().max(255).allow('', null),
  ...geocodeSource(),
}).min(1);

const weeklyHoursSchema = Joi.object({
  hours: Joi.array().items(Joi.object({
    day_of_week: Joi.number().integer().min(0).max(6).required(),
    open_time: Joi.string().pattern(/^\d{2}:\d{2}(:\d{2})?$/).allow(null),
    close_time: Joi.string().pattern(/^\d{2}:\d{2}(:\d{2})?$/).allow(null),
    is_closed: Joi.boolean().required(),
    notes: Joi.string().max(200).optional().allow('', null),
  })).min(1).max(7 * MAX_TIMES_A_DAY).required(),
});

const specialDayFields = {
  date: Joi.string().isoDate(),
  label: Joi.string().max(100).allow('', null),
  open_time: Joi.string().pattern(/^\d{2}:\d{2}(:\d{2})?$/).allow(null),
  close_time: Joi.string().pattern(/^\d{2}:\d{2}(:\d{2})?$/).allow(null),
  is_closed: Joi.boolean(),
  notes: Joi.string().max(200).allow('', null),
};
const specialHoursSchema = Joi.object({
  ...specialDayFields,
  date: specialDayFields.date.required(),
  is_closed: specialDayFields.is_closed.required(),
  // The last day of a run of days ("closed December 24 to 26"), saved as one row a day.
  end_date: Joi.string().isoDate().allow(null),
});
const updateSpecialHoursSchema = Joi.object(specialDayFields).min(1);

const createCategorySchema = Joi.object({
  name: Joi.string().min(1).max(100).required(),
  description: Joi.string().max(500).optional().allow('', null),
  slug: Joi.string().max(100).optional().allow('', null),
  sort_order: Joi.number().integer().min(0).optional(),
});

const updateCategorySchema = createCategorySchema.fork(['name'], (field) => field.optional());

const createCatalogItemSchema = Joi.object({
  category_id: Joi.string().uuid().optional().allow(null),
  name: Joi.string().min(1).max(200).required(),
  description: Joi.string().max(5000).optional().allow('', null),
  kind: Joi.string().valid(...CATALOG_ITEM_KINDS).optional(),
  price_cents: Joi.number().integer().min(0).max(catalogItems.MAX_PRICE_CENTS).optional().allow(null),
  price_max_cents: Joi.number().integer().min(0).max(catalogItems.MAX_PRICE_CENTS).optional().allow(null),
  price_unit: Joi.string().max(30).optional().allow('', null),
  currency: Joi.string().max(5).optional(),
  duration_minutes: Joi.number().integer().min(0).max(catalogItems.MAX_PRICE_CENTS).optional().allow(null),
  image_file_id: Joi.string().uuid().optional().allow(null),
  image_url: Joi.string().uri().optional().allow('', null),
  gallery_file_ids: Joi.array().items(Joi.string().uuid()).max(20).optional(),
  status: Joi.string().valid(...CATALOG_ITEM_STATUSES).optional(),
  is_featured: Joi.boolean().optional(),
  available_at_location_ids: Joi.array().items(Joi.string().uuid()).unique().max(soldAt.MAX_LOCATIONS).optional(),
  tags: Joi.array().items(Joi.string().max(50)).max(20).optional(),
  details: Joi.object().optional(),
  sort_order: Joi.number().integer().min(0).optional(),
  suggested_amounts: Joi.array().items(Joi.number().integer().min(100)).max(6).optional().allow(null),
  tax_deductible: Joi.boolean().optional(),
  suggested_description: Joi.string().max(200).optional().allow('', null),
  // Ordering for pickup (Wave D): whether people can order it, its options, and its stock.
  ...storefrontPage.itemKeys,
});

const updateCatalogItemSchema = createCatalogItemSchema.fork(
  ['name'],
  (schema) => schema.optional()
// Sent beside a changed count: the one the form opened with, null where nobody counted (itemSaves.saveForm).
).keys({ seen_quantity: Joi.number().integer().optional().allow(null) }).min(1);

// The creates also take a client key (null from Android's full-form item body), so a retry answers with the row the
// first attempt made. Updates don't: an unknown key is stripped there.
const createCategoryRequestSchema = createCategorySchema.keys({ client_request_id: Joi.string().uuid().allow(null) });
const createCatalogItemRequestSchema = createCatalogItemSchema.keys({ client_request_id: Joi.string().uuid().allow(null) });

/** A count that can't be saved as it was sent, in the words the screen shows (services/businessCommerce/stockSplit.js). */
const refuseCounts = (res, { status, ...said }) => res.status(status).json(said);
// Item photos must be uploaded files: an outside link would show its owner who viewed the business and when,
// and its picture could change after posting.
const CATALOG_OUTSIDE_IMAGE_ERROR = 'Attach photos by uploading them.';

const createPageSchema = Joi.object({
  slug: Joi.string().min(1).max(100).required(),
  title: Joi.string().min(1).max(200).required(),
  description: Joi.string().max(1000).optional().allow('', null),
  is_default: Joi.boolean().optional(),
  show_in_nav: Joi.boolean().optional(),
  nav_order: Joi.number().integer().min(0).optional(),
  icon_key: Joi.string().max(50).optional().allow('', null),
  seo: Joi.object().optional(),
  theme: Joi.object().optional(),
});

const updatePageSchema = Joi.object({
  slug: Joi.string().min(1).max(100),
  title: Joi.string().min(1).max(200),
  description: Joi.string().max(1000).allow('', null),
  is_default: Joi.boolean(),
  show_in_nav: Joi.boolean(),
  nav_order: Joi.number().integer().min(0),
  icon_key: Joi.string().max(50).allow('', null),
  seo: Joi.object(),
  theme: Joi.object(),
}).min(1);

// A hero (`cta`) or CTA-block (`buttons`) button's link is opened by every client, so it can only be an
// http(s) web address, never javascript:, data: or another scheme. The rest of block data stays free-form.
const blockButtonsSchema = Joi.array().items(Joi.object({
  url: Joi.string().trim().uri({ scheme: ['http', 'https'] }).allow('', null)
    .messages({ 'string.uri': 'A button link must be a web address starting with https://', 'string.uriCustomScheme': 'A button link must be a web address starting with https://' }),
}).unknown(true));

const blockSchema = Joi.object({
  id: Joi.string().uuid().optional(), // for existing blocks
  block_type: Joi.string().valid(...VALID_BLOCK_TYPES).required(),
  schema_version: Joi.number().integer().min(1).optional(),
  sort_order: Joi.number().integer().min(0).required(),
  data: Joi.object({ cta: blockButtonsSchema, buttons: blockButtonsSchema }).unknown(true).required(),
  settings: Joi.object().optional(),
  location_id: Joi.string().uuid().optional().allow(null),
  show_from: Joi.string().isoDate().optional().allow(null),
  show_until: Joi.string().isoDate().optional().allow(null),
  is_visible: Joi.boolean().optional(),
});

const saveDraftBlocksSchema = Joi.object({
  blocks: Joi.array().items(blockSchema).max(MAX_BLOCKS_PER_PAGE).required(),
});


// ============ HELPERS ============

const formatLocationForDB = (latitude, longitude) => {
  return `POINT(${longitude} ${latitude})`;
};

const parsePostGISPoint = (point) => {
  if (!point) return null;
  if (typeof point === 'object' && point.coordinates) {
    return { longitude: point.coordinates[0], latitude: point.coordinates[1] };
  }
  const str = String(point);
  const wktMatch = str.match(/POINT\(([^ ]+) ([^ ]+)\)/);
  if (wktMatch) {
    return { longitude: parseFloat(wktMatch[1]), latitude: parseFloat(wktMatch[2]) };
  }
  // WKB hex (Supabase returns geography columns in this format)
  if (/^[0-9a-fA-F]+$/.test(str) && (str.length === 42 || str.length === 50)) {
    try {
      const buf = Buffer.from(str, 'hex');
      const le = buf[0] === 1;
      const wkbType = le ? buf.readUInt32LE(1) : buf.readUInt32BE(1);
      const hasSRID = (wkbType & 0x20000000) !== 0;
      const geomType = wkbType & 0xFF;
      if (geomType !== 1) return null;
      const coordOffset = hasSRID ? 9 : 5;
      const lng = le ? buf.readDoubleLE(coordOffset) : buf.readDoubleBE(coordOffset);
      const lat = le ? buf.readDoubleLE(coordOffset + 8) : buf.readDoubleBE(coordOffset + 8);
      if (Number.isFinite(lng) && Number.isFinite(lat)) {
        return { longitude: lng, latitude: lat };
      }
    } catch (_) {
      return null;
    }
  }
  return null;
};

/** Strip raw validation response from a verdict before sending to client. */
const stripRawData = (verdict) => {
  const clean = { ...verdict };
  delete clean.raw_validation_response;
  return clean;
};


// ================================================================
//  USERNAME AVAILABILITY CHECK
// ================================================================

/**
 * GET /check-username — Check if a business username is available.
 * No auth required. Returns { available, reason? }.
 */
router.get('/check-username', async (req, res) => {
  try {
    const raw = (req.query.username || '').toLowerCase().trim();

    // Validate format
    if (!raw || raw.length < 3 || raw.length > 30 || !/^[a-z0-9_]+$/.test(raw)) {
      return res.json({ available: false, reason: 'invalid' });
    }

    // Check reserved list
    if (RESERVED_USERNAMES.has(raw)) {
      return res.json({ available: false, reason: 'reserved' });
    }

    // Check database uniqueness
    const { data: existing } = await supabaseAdmin
      .from('User')
      .select('id')
      .eq('username', raw)
      .maybeSingle();

    if (existing) {
      return res.json({ available: false, reason: 'taken' });
    }

    res.json({ available: true });
  } catch (err) {
    logger.error('check-username error', { error: err.message });
    res.status(500).json({ available: false, reason: 'error' });
  }
});


// ================================================================
//  BUSINESS CRUD
// ================================================================

// The owner's seat: the identity the dashboard Team tab, seat invites and Profiles & Privacy read. The
// business already exists by then, so a failure is logged rather than undoing the creation.
async function bootstrapOwnerSeat(businessUserId, actorId) {
  try {
    await membershipService.ensureSeat({
      businessUserId,
      userId: actorId,
      roleBase: 'owner',
      bindingMethod: 'owner_bootstrap',
    });
  } catch (err) {
    logger.error('Owner seat bootstrap failed', { businessUserId, error: err.message || err });
  }
}

/** What the address check proved of a location: nothing while its house number, or all but its town, is unknown. */
function provedTier(verdict) {
  return verdict.decision.status === 'ok' && !(verdict.decision.reasons || []).includes('HOUSE_NUMBER_NOT_FOUND') ? 'bl1_deliverable' : 'bl0_none';
}

// The create wizard saves its address without coordinates. Looking the address up once gives the location its time
// zone, so the profile and Discover read its hours where it is. The coordinates aren't saved: the wizard's location
// has never had a map pin, and giving it one is a visible change of its own.
async function fillLocationTimezone(locationId, { address, city, state, zipcode, country }) {
  const geo = await geocodeAddress(address, city, state, zipcode, country);
  const timezone = geo && timezoneFromCoordinates(geo.latitude, geo.longitude, null);
  if (!timezone) return;
  const { error } = await supabaseAdmin
    .from('BusinessLocation')
    .update({ timezone })
    .eq('id', locationId)
    .is('timezone', null);
  if (error) throw error;
}

/** The wizard's suite or unit: the create function takes the street alone. A failure is logged; Locations can add it. */
async function saveWizardSuite(businessUserId, locationId, { address, address2, city, state, zipcode, country }) {
  const { error } = await supabaseAdmin.from('BusinessLocation')
    .update({ address2, address_hash: computeAddressHash(address, address2, city, state || '', zipcode || '', country || 'US') })
    .eq('id', locationId);
  if (error) logger.error('Suite not saved after create', { businessUserId, locationId, error: error.message });
}

// What the create wizard is told when its address fails the checks the locations route runs. The phone wizards show
// the sentence under Create; nothing has been created, so the owner can change the address or skip it.
const WIZARD_ADDRESS_IN_USE = 'This address is already used by a home or business on Pantopus. '
  + 'Go back and change it, or tap Skip location for now.';
const WIZARD_VERIFIED_NAME_AT_ADDRESS = `${VERIFIED_NAME_AT_ADDRESS} `
  + 'To carry on now, go back and change the address, or tap Skip location for now.';
const WIZARD_ADDRESS_UNCHECKED = 'We couldn\'t check this address just now. '
  + 'Try again in a moment, or tap Skip location for now.';
const WIZARD_ADDRESS_REJECTIONS = {
  po_box: 'A PO box can\'t be a business location. Go back and enter the street address, or tap Skip location for now.',
  cmra_detected: 'A mailbox store address can\'t be a business location. '
    + 'Go back and enter the street address, or tap Skip location for now.',
  undeliverable: 'We couldn\'t find this address. Go back and check it, or tap Skip location for now.',
  // An app from before the wizard had a suite line sends none (wizardAddressRefusal tells the two apart).
  need_suite: 'This building needs a suite number, which this step can\'t take yet. '
    + 'Tap Skip location for now and add the address from your business\'s Locations page.',
  service_error: WIZARD_ADDRESS_UNCHECKED,
};

const WIZARD_SUITE_NEEDED = 'This address has several businesses in it. Go back and add your suite or unit.';

function wizardAddressRefusal(verdict, location) {
  const status = verdict?.decision?.status;
  if (status === 'need_suite' && location?.address2 !== undefined) {
    return { status: 422, code: 'ADDRESS_REJECTED', error: WIZARD_SUITE_NEEDED };
  }
  if (status === 'conflict') {
    // A table that couldn't be read counts as a conflict (fail closed); the owner hears the check didn't run.
    const error = {
      same_name: WIZARD_VERIFIED_NAME_AT_ADDRESS, unchecked: WIZARD_ADDRESS_UNCHECKED, in_use: WIZARD_ADDRESS_IN_USE,
    }[conflictKind(verdict)];
    return { status: 409, code: 'ADDRESS_CONFLICT', error };
  }
  const error = WIZARD_ADDRESS_REJECTIONS[status];
  return error ? { status: 422, code: 'ADDRESS_REJECTED', error } : null;
}

// A repeat of this person's own create (a phone's silent re-send, or a retry after a lost reply) finds the business it
// made: the username is a business with these same name and email details, made in the last half hour, owned by this
// person and not yet published. The create then answers as the first one did, so the app goes on to its logo and
// publish steps instead of being told its own username is taken.
const REPEAT_CREATE_WINDOW_MS = 30 * 60 * 1000;
const foldEmail = (value) => String(value ?? '').trim().toLowerCase();
async function findOwnRepeatCreate(actorId, { username, name, email }) {
  const { data: account } = await supabaseAdmin
    .from('User')
    .select('id, name, email, created_at')
    .eq('username', username)
    .eq('account_type', 'business')
    .maybeSingle();
  // The create stores both as sent; a retyped retry may differ in outer spaces or the email's case. A business made
  // with the owner's own email has an internal account email; its typed email is the profile's public email.
  const sameName = String(account?.name ?? '').trim() === String(name).trim();
  const sameEmail = foldEmail(account?.email) === foldEmail(email);
  const internal = isInternalBusinessEmail(account?.email);
  if (!account || !sameName || (!sameEmail && !internal)
    || Date.now() - new Date(account.created_at).getTime() > REPEAT_CREATE_WINDOW_MS) return null;
  const { data: owner } = await supabaseAdmin
    .from('BusinessTeam')
    .select('id')
    .eq('business_user_id', account.id)
    .eq('user_id', actorId)
    .eq('role_base', 'owner')
    .eq('is_active', true)
    .limit(1)
    .maybeSingle();
  if (!owner) return null;
  const { data: profile } = await supabaseAdmin
    .from('BusinessProfile')
    .select('is_published, primary_location_id, public_email')
    .eq('business_user_id', account.id)
    .maybeSingle();
  if (!profile || profile.is_published) return null;
  // (The public email is still internal for a moment while the first create finishes writing it.)
  if (!sameEmail && foldEmail(profile.public_email) !== foldEmail(email)
    && !isInternalBusinessEmail(profile.public_email)) return null;
  return { id: account.id, locationId: profile.primary_location_id || null };
}

// The create's email step. The owner's own account email is theirs (User.email is unique), so a business made with it
// gets an internal, non-login account email and keeps the typed email as its public contact; until December 2026 this
// answered 409 EMAIL_IS_PERSONAL. Another account's email is still refused. Answers { accountEmail } or { refusal }.
async function businessAccountEmail(actorId, email) {
  const { data: existingEmail } = await supabaseAdmin
    .from('User').select('id').eq('email', email).maybeSingle();
  if (!existingEmail) return { accountEmail: email, personal: false };
  if (existingEmail.id === actorId) {
    // A placeholder until the business has its id; adoptPublicEmail renames it to biz+<business id>.
    return { accountEmail: internalBusinessEmail(randomUUID()), personal: true };
  }
  return { refusal: { status: 409, error: 'Email already in use by another account', code: 'EMAIL_TAKEN' } };
}

// After a create with the owner's own email: the typed email becomes the public contact (the RPC wrote the internal
// one there), and the account email becomes biz+<business id>. The public email goes first, tried twice: it is what
// the business page shows.
async function adoptPublicEmail(businessUserId, email) {
  for (let attempt = 0; attempt < 2; attempt += 1) {
    const { error } = await supabaseAdmin
      .from('BusinessProfile')
      .update({ public_email: email })
      .eq('business_user_id', businessUserId);
    if (!error) break;
    logger.error('Business public email not saved after create', { businessUserId, attempt, error: error.message });
  }
  const { error } = await supabaseAdmin
    .from('User')
    .update({ email: internalBusinessEmail(businessUserId) })
    .eq('id', businessUserId);
  if (error) logger.warn('Business internal email not renamed after create', { businessUserId, error: error.message });
}

/** A new pop-up's dates. The business is already made, so a failure is logged and its owner can set them again. */
async function savePopupWindow(businessUserId, { active_from: from, active_until: until }) {
  if (!from && !until) return;
  const { error } = await supabaseAdmin.from('BusinessProfile')
    .update({ active_from: from || null, active_until: until || null }).eq('business_user_id', businessUserId);
  if (error) logger.error('Pop-up dates not saved after create', { businessUserId, error: error.message });
}

// An identical create that started at the same moment can win the username (23505 from the RPC); its rows are
// committed within moments.
const REPEAT_CREATE_SETTLE_MS = 500;

function answerRepeatCreate(res, repeat, { username, name, email }, withLocation) {
  logger.info('Business create repeated - answering as the first', { businessUserId: repeat.id });
  return res.status(201).json({
    message: 'Business created',
    business: { id: repeat.id, username, name, email, account_type: 'business' },
    ...(withLocation ? { location_id: repeat.locationId } : {}),
  });
}

/**
 * POST / — Create a new business
 *
 * Atomically creates User, BusinessProfile, BusinessPrivate, BusinessTeam
 * (owner), and default BusinessPage via the create_business_transaction RPC.
 */
router.post('/', verifyToken, validate(createBusinessSchema), async (req, res) => {
  try {
    const actorId = req.user.id;
    const { username, name, email, business_type, categories, description, public_phone, website } = req.body;
    const windowProblem = popupWindowProblem(req.body.active_from, req.body.active_until);
    if (windowProblem) return res.status(400).json({ error: windowProblem });

    // 1) Reserved username check — before any DB operations
    if (RESERVED_USERNAMES.has(username.toLowerCase())) {
      return res.status(409).json({ error: 'This username is reserved', code: 'USERNAME_RESERVED' });
    }

    // A repeat of this person's own create answers as the first one did (and creates nothing, so no rate limit).
    const repeat = await findOwnRepeatCreate(actorId, { username, name, email });
    if (repeat) return answerRepeatCreate(res, repeat, { username, name, email }, false);

    // 2) Rate limiting — max 3 businesses created per user per 24 hours
    //    Check both seat-based and legacy BusinessTeam
    const twentyFourHoursAgo = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();

    // Seat-based ownership count
    const { data: ownedSeats } = await supabaseAdmin
      .from('SeatBinding')
      .select('seat:seat_id ( business_user_id, role_base, is_active, created_at )')
      .eq('user_id', actorId);
    const recentSeatCount = (ownedSeats || [])
      .filter(s => s.seat?.is_active && s.seat?.role_base === 'owner' && s.seat?.created_at >= twentyFourHoursAgo)
      .length;

    // Fallback: also check legacy BusinessTeam
    const { count: legacyCount } = await supabaseAdmin
      .from('BusinessTeam')
      .select('id', { count: 'exact', head: true })
      .eq('user_id', actorId)
      .eq('role_base', 'owner')
      .eq('is_active', true)
      .gte('joined_at', twentyFourHoursAgo);

    const recentCount = Math.max(recentSeatCount, legacyCount || 0);

    if ((recentCount || 0) >= 3) {
      return res.status(429).json({
        error: 'Too many businesses created recently. Please try again tomorrow.',
        code: 'RATE_LIMITED',
      });
    }

    // 3) Check username uniqueness
    const { data: existing } = await supabaseAdmin
      .from('User')
      .select('id')
      .eq('username', username)
      .maybeSingle();

    if (existing) {
      return res.status(409).json({ error: 'Username already taken', code: 'USERNAME_TAKEN' });
    }

    // 4) The account email: the typed one, or an internal one when it is the owner's own account email
    const emailStep = await businessAccountEmail(actorId, email);
    if (emailStep.refusal) {
      return res.status(emailStep.refusal.status).json({ error: emailStep.refusal.error, code: emailStep.refusal.code });
    }

    // 5) Atomic creation via RPC
    const { data, error: rpcErr } = await supabaseAdmin.rpc('create_business_transaction', {
      p_username: username,
      p_name: name,
      p_email: emailStep.accountEmail,
      p_business_type: business_type || 'for_profit',
      p_categories: categories || [],
      p_description: description || null,
      p_public_phone: public_phone || null,
      p_website: website || null,
      p_actor_user_id: actorId,
    });

    if (rpcErr) {
      if (rpcErr.code === '23505') {
        await new Promise((resolve) => { setTimeout(resolve, REPEAT_CREATE_SETTLE_MS); });
        const winner = await findOwnRepeatCreate(actorId, { username, name, email });
        if (winner) return answerRepeatCreate(res, winner, { username, name, email }, false);
      }
      logger.error('create_business_transaction RPC failed', { error: rpcErr.message });
      return res.status(500).json({ error: 'Failed to create business', code: 'CREATION_FAILED' });
    }

    const businessUserId = data.business_user_id;
    if (emailStep.personal) await adoptPublicEmail(businessUserId, email);
    await savePopupWindow(businessUserId, req.body);
    await bootstrapOwnerSeat(businessUserId, actorId);

    // 6a) Apply entity-type side effects (fee override, nonprofit flags)
    applyEntityTypeSideEffects(businessUserId, business_type || 'for_profit', {
      actorUserId: actorId,
    }).catch((err) => {
      logger.error('Post-creation entity type side effects failed', { businessUserId, error: err.message });
    });

    // 6b) Calculate profile completeness (fire-and-forget with error logging)
    calculateAndStoreCompleteness(businessUserId).catch((err) => {
      logger.error('Post-creation completeness calculation failed', { businessUserId, error: err.message });
    });

    await writeAuditLog(businessUserId, actorId, 'create_business', 'User', businessUserId, { username, name });

    res.status(201).json({
      message: 'Business created',
      business: {
        id: businessUserId,
        username,
        name,
        email,
        account_type: 'business',
      },
    });
  } catch (err) {
    logger.error('Create business error', { error: err.message });
    res.status(500).json({ error: 'Failed to create business', code: 'INTERNAL_ERROR' });
  }
});


/**
 * POST /create-full — Create a business with optional location + hours in one call
 *
 * Eliminates ghost accounts by deferring all creation to a single atomic step.
 * Used by the refactored creation wizard.
 */
const createBusinessFullSchema = Joi.object({
  // The account's column holds 30. A longer one (an app builds it from the business's name) is cut, and ends in a mark of
  // the whole so two long names stay two and the same one is the same again.
  username: Joi.string().min(3).max(40).regex(/^[a-z0-9_]+$/).required()
    .custom((name) => (name.length <= 30 ? name
      : `${name.slice(0, 23).replace(/_+$/, '')}_${createHash('sha256').update(name).digest('hex').slice(0, 6)}`)),
  name: Joi.string().min(1).max(100).required(),
  email: Joi.string().email().required(),
  business_type: Joi.string().valid(...Array.from(ENTITY_TYPES)).optional(),
  categories: Joi.array().items(Joi.string().max(50)).max(10).optional(),
  description: Joi.string().max(2000).allow('', null).optional(),
  public_phone: Joi.string().max(30).allow('', null).optional(),
  website: websiteUrl().max(200).allow('', null).optional(),
  ...popupWindow(),
  // Optional location
  location: Joi.object({
    label: Joi.string().max(100).optional(),
    address: Joi.string().max(200).required(),
    address2: Joi.string().max(255).allow('', null).optional(),
    city: Joi.string().max(100).required(),
    state: Joi.string().max(100).allow('', null).optional(),
    zipcode: Joi.string().max(20).allow('', null).optional(),
    country: Joi.string().max(5).default('US'),
  }).optional().allow(null),
  // Optional hours
  hours: Joi.array().items(Joi.object({
    day_of_week: Joi.number().integer().min(0).max(6).required(),
    open_time: Joi.string().max(10).allow('', null).optional(),
    close_time: Joi.string().max(10).allow('', null).optional(),
    is_closed: Joi.boolean().optional(),
  })).max(7 * MAX_TIMES_A_DAY).optional().allow(null),
});

router.post('/create-full', verifyToken, validate(createBusinessFullSchema), async (req, res) => {
  try {
    const actorId = req.user.id;
    const { username, name, email, business_type, categories, description, public_phone, website, location, hours } = req.body;
    const createProblem = popupWindowProblem(req.body.active_from, req.body.active_until) || weeklyHoursProblem(hours);
    if (createProblem) return res.status(400).json({ error: createProblem });

    // 1) Reserved username check
    if (RESERVED_USERNAMES.has(username.toLowerCase())) {
      return res.status(409).json({ error: 'This username is reserved', code: 'USERNAME_RESERVED' });
    }

    // A repeat of this person's own create answers as the first one did (and creates nothing, so no rate limit).
    const repeat = await findOwnRepeatCreate(actorId, { username, name, email });
    if (repeat) return answerRepeatCreate(res, repeat, { username, name, email }, true);

    // 2) Rate limiting — max 3 businesses per user per 24 hours
    const twentyFourHoursAgo = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
    const { data: ownedSeats } = await supabaseAdmin
      .from('SeatBinding')
      .select('seat:seat_id ( business_user_id, role_base, is_active, created_at )')
      .eq('user_id', actorId);
    const recentSeatCount = (ownedSeats || [])
      .filter(s => s.seat?.is_active && s.seat?.role_base === 'owner' && s.seat?.created_at >= twentyFourHoursAgo)
      .length;
    const { count: legacyCount } = await supabaseAdmin
      .from('BusinessTeam')
      .select('id', { count: 'exact', head: true })
      .eq('user_id', actorId)
      .eq('role_base', 'owner')
      .eq('is_active', true)
      .gte('joined_at', twentyFourHoursAgo);
    if (Math.max(recentSeatCount, legacyCount || 0) >= 3) {
      return res.status(429).json({ error: 'Too many businesses created recently. Please try again tomorrow.', code: 'RATE_LIMITED' });
    }

    // 3) Username uniqueness
    const { data: existing } = await supabaseAdmin
      .from('User').select('id').eq('username', username).maybeSingle();
    if (existing) {
      return res.status(409).json({ error: 'Username already taken', code: 'USERNAME_TAKEN' });
    }

    // 4) The account email: the typed one, or an internal one when it is the owner's own account email
    const emailStep = await businessAccountEmail(actorId, email);
    if (emailStep.refusal) {
      return res.status(emailStep.refusal.status).json({ error: emailStep.refusal.error, code: emailStep.refusal.code });
    }

    // 5) Build hours JSON for RPC (pass as plain array — Supabase serialises to jsonb)
    const hoursJson = hours && hours.length > 0
      ? hours.map(h => ({
          day_of_week: h.day_of_week,
          open_time: h.is_closed ? null : (h.open_time || null),
          close_time: h.is_closed ? null : (h.close_time || null),
          is_closed: h.is_closed || false,
        }))
      : null;

    // 5b) CRIT-01, the wizard half: the locations route runs the address decision engine (household conflict
    // included) before it saves an address, but the wizard's location went straight into the RPC, so a business
    // made at a stranger's verified home published their street. The address now takes the same gate before
    // anything is created. need_suite is refused too: that verdict returns before the household check runs.
    if (location) {
      const verdict = await validateBusinessAddress({
        address: location.address,
        address2: location.address2 || '',
        city: location.city,
        state: location.state || '',
        zipcode: location.zipcode || '',
        country: location.country || 'US',
        // No business exists yet, so a location already listed at this address is another business's. Its name
        // decides whether a verified business there stops this one.
        business_user_id: null,
        business_name: name,
      });
      const refusal = wizardAddressRefusal(verdict, location);
      if (refusal) return res.status(refusal.status).json({ error: refusal.error, code: refusal.code });
    }

    // 6) Atomic creation via RPC
    const { data, error: rpcErr } = await supabaseAdmin.rpc('create_business_full', {
      p_username: username,
      p_name: name,
      p_email: emailStep.accountEmail,
      p_business_type: business_type || 'for_profit',
      p_categories: categories || [],
      p_description: description || null,
      p_public_phone: public_phone || null,
      p_website: website || null,
      p_actor_user_id: actorId,
      p_location_address: location?.address || null,
      p_location_city: location?.city || null,
      p_location_state: location?.state || null,
      p_location_zipcode: location?.zipcode || null,
      p_location_country: location?.country || 'US',
      p_location_label: location?.label || 'Main',
      p_hours: hoursJson,
    });

    if (rpcErr) {
      if (rpcErr.code === '23505') {
        await new Promise((resolve) => { setTimeout(resolve, REPEAT_CREATE_SETTLE_MS); });
        const winner = await findOwnRepeatCreate(actorId, { username, name, email });
        if (winner) return answerRepeatCreate(res, winner, { username, name, email }, true);
      }
      logger.error('create_business_full RPC failed', { error: rpcErr.message });
      return res.status(500).json({ error: 'Failed to create business', code: 'CREATION_FAILED' });
    }

    const businessUserId = data.business_user_id;
    if (emailStep.personal) await adoptPublicEmail(businessUserId, email);
    await savePopupWindow(businessUserId, req.body);
    await bootstrapOwnerSeat(businessUserId, actorId);

    // 7) Post-creation side effects (fire-and-forget)

    // Bridge sole_proprietor to personal identity
    const entityType = business_type || 'for_profit';
    if (entityType === 'sole_proprietor') {
      await supabaseAdmin
        .from('BusinessProfile')
        .update({ personal_user_id: actorId })
        .eq('business_user_id', businessUserId);
    }

    applyEntityTypeSideEffects(businessUserId, entityType, {
      actorUserId: actorId,
    }).catch((err) => {
      logger.error('Post-creation entity type side effects failed', { businessUserId, error: err.message });
    });

    calculateAndStoreCompleteness(businessUserId).catch((err) => {
      logger.error('Post-creation completeness calculation failed', { businessUserId, error: err.message });
    });

    if (data.location_id && location?.address2) await saveWizardSuite(businessUserId, data.location_id, location);

    if (data.location_id) {
      fillLocationTimezone(data.location_id, location).catch((err) => {
        logger.error('Post-creation location time zone failed', { businessUserId, error: err.message });
      });
    }

    await writeAuditLog(businessUserId, actorId, 'create_business', 'User', businessUserId, { username, name, method: 'create-full' });

    res.status(201).json({
      message: 'Business created',
      business: {
        id: businessUserId,
        username,
        name,
        email,
        account_type: 'business',
      },
      location_id: data.location_id || null,
    });
  } catch (err) {
    logger.error('Create business full error', { error: err.message });
    res.status(500).json({ error: 'Failed to create business', code: 'INTERNAL_ERROR' });
  }
});


/**
 * GET /my-businesses — List businesses the current user is a member of
 */
router.get('/my-businesses', verifyToken, async (req, res) => {
  try {
    const userId = req.user.id;

    // Seat-based: get all active seats for this user
    const { getAllSeatsForUser } = require('../utils/seatPermissions');
    const seats = await getAllSeatsForUser(userId);

    let memberships;
    if (seats.length > 0) {
      // Map seat data to the shape expected downstream. T6.3f added city/state
      // so My businesses can render the locality body without a second hop.
      const bizIds = seats.map(s => s.business_user_id);
      const { data: bizUsers } = await supabaseAdmin
        .from('User')
        .select('id, username, name, email, profile_picture_url, account_type, city, state, average_rating, review_count')
        .in('id', bizIds);
      const bizMap = {};
      for (const u of (bizUsers || [])) bizMap[u.id] = u;

      memberships = seats.map(s => ({
        id: s.seat_id,
        role_base: s.role_base,
        title: s.display_name,
        joined_at: null,
        business_user_id: s.business_user_id,
        business: bizMap[s.business_user_id] || { id: s.business_user_id, username: s.business_username, name: s.business_name },
      }));
    } else {
      // Fallback to legacy BusinessTeam. T6.3f added city/state on the join.
      const { data, error } = await supabaseAdmin
        .from('BusinessTeam')
        .select(`
          id,
          role_base,
          title,
          joined_at,
          business_user_id,
          business:business_user_id (
            id, username, name, email, profile_picture_url, account_type, city, state, average_rating, review_count
          )
        `)
        .eq('user_id', userId)
        .eq('is_active', true)
        .order('joined_at', { ascending: false });

      if (error) {
        logger.error('Error fetching my businesses', { error: error.message });
        return res.status(500).json({ error: 'Failed to fetch businesses' });
      }
      memberships = data || [];
    }

    // Enrich with profile data
    const businessIds = (memberships || []).map(m => m.business_user_id);
    let profiles = [];
    if (businessIds.length > 0) {
      // verification_status is what the server checks (plans, founding offer, invoices); the apps' verified
      // mark reads it too. The identity tier stays for older app builds, which read only that.
      const { data: profileData } = await supabaseAdmin
        .from('BusinessProfile')
        .select('business_user_id, business_type, categories, is_published, logo_file_id, banner_file_id, description, identity_verification_tier, verification_status, public_email')
        .in('business_user_id', businessIds);
      profiles = profileData || [];
    }

    const profileMap = {};
    for (const p of profiles) {
      profileMap[p.business_user_id] = p;
    }

    // A business's address lives on its locations, not its account row, so a card with
    // no city/state there read "Online only". Fill them from the primary location.
    const missingPlace = (memberships || [])
      .filter((m) => m.business && !m.business.city && !m.business.state)
      .map((m) => m.business_user_id);
    if (missingPlace.length > 0) {
      const { data: primaryLocations } = await supabaseAdmin
        .from('BusinessLocation')
        .select('business_user_id, city, state')
        .in('business_user_id', missingPlace)
        .eq('is_primary', true)
        .eq('is_active', true);
      const locationMap = new Map((primaryLocations || []).map((l) => [l.business_user_id, l]));
      for (const m of memberships) {
        const loc = locationMap.get(m.business_user_id);
        if (loc && m.business && !m.business.city && !m.business.state) {
          m.business = { ...m.business, city: loc.city || null, state: loc.state || null };
        }
      }
    }

    // ── Per-business signals for the My businesses cards ────────────────
    //   team             → how many are on it (nobody who is only invited so far) + up to 3 member chips
    //   stats.open_chats → the business's own unread, active conversations
    //   stats.bookings_this_week → bookings made in the last 7 days, called-off ones left out
    const initialsFrom = (name) => {
      if (!name || typeof name !== 'string') return '?';
      const parts = name.trim().split(/\s+/).filter(Boolean);
      if (parts.length === 0) return '?';
      if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
      return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
    };

    const teamMap = {};
    const chatMap = {};
    const bookingMap = {};
    if (businessIds.length > 0) {
      const weekAgoISO = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000).toISOString();
      const [seatRows, chatRows] = await Promise.all([
        supabaseAdmin
          .from('BusinessSeat')
          .select('business_user_id, display_name, display_avatar_file_id, invite_status')
          .in('business_user_id', businessIds)
          .eq('is_active', true)
          .order('created_at', { ascending: true }),
        supabaseAdmin
          .from('ChatParticipant')
          .select('user_id')
          .in('user_id', businessIds)
          .eq('is_active', true)
          .gt('unread_count', 0),
        // Counted per business: reading the rows stops at the Data API's 1,000. A booking with several hosts has a row
        // for each; only its own is counted.
        ...businessIds.map(async (id) => {
          const { count, error: countError } = await supabaseAdmin
            .from('Booking')
            .select('id', { count: 'exact', head: true })
            .eq('owner_type', 'business')
            .eq('owner_id', id)
            .is('cohost_of_booking_id', null)
            .not('status', 'in', '(cancelled,declined)')
            .gte('created_at', weekAgoISO);
          if (countError) logger.warn('My businesses: bookings not counted', { businessId: id, error: countError.message });
          bookingMap[id] = count || 0;
        }),
      ]);

      for (const seat of (seatRows.data || [])) {
        if (seat.invite_status === 'pending') continue;
        const team = teamMap[seat.business_user_id]
          || (teamMap[seat.business_user_id] = { count: 0, members: [] });
        team.count += 1;
        if (team.members.length < 3) {
          team.members.push({
            name: seat.display_name || null,
            initials: initialsFrom(seat.display_name),
            avatar_file_id: seat.display_avatar_file_id || null,
          });
        }
      }
      for (const row of (chatRows.data || [])) {
        chatMap[row.user_id] = (chatMap[row.user_id] || 0) + 1;
      }
    }

    // A business made with its owner's own email shows that email, not its internal account address.
    for (const m of (memberships || [])) {
      if (m.business && isInternalBusinessEmail(m.business.email)) {
        m.business = { ...m.business, email: businessContactEmail(m.business.email, profileMap[m.business_user_id]?.public_email) };
      }
    }
    const businesses = (memberships || []).map(m => ({
      ...m,
      profile: profileMap[m.business_user_id] || null,
      team: teamMap[m.business_user_id] || { count: 0, members: [] },
      stats: {
        open_chats: chatMap[m.business_user_id] || 0,
        bookings_this_week: bookingMap[m.business_user_id] || 0,
      },
    }));

    res.json({ businesses });
  } catch (err) {
    logger.error('My businesses error', { error: err.message });
    res.status(500).json({ error: 'Failed to fetch businesses' });
  }
});

/** What a business that names no kind is, from its legal type; the plain ones say nothing. */
const LEGAL_TYPE_IN_WORDS = {
  home_service: 'Home service',
  nonprofit_501c3: 'Nonprofit',
  religious_org: 'Religious organization',
  community_group: 'Community group',
  pop_up_temporary: 'Pop-up',
};

/**
 * GET /discover — Search published businesses for discovery
 * Query:
 *   q (required, min 2)
 *   limit (default 20, max 50)
 *   offset (default 0)
 */
router.get('/discover', verifyToken, async (req, res) => {
  try {
    const { q = '', limit = 20, offset = 0 } = req.query;
    const viewerId = req.user.id;
    const queryText = require('../services/businessMap/searchWords').typedText(q);
    const safeLimit = Math.min(parseInt(limit) || 20, 50);
    const safeOffset = Math.max(parseInt(offset) || 0, 0);

    if (queryText.length < 2) {
      return res.status(400).json({ error: 'Query must be at least 2 characters' });
    }

    // Where the person is, or their home: nearer businesses come first.
    let lat = parseFloat(req.query.lat) || parseFloat(req.query.latitude) || null;
    let lng = parseFloat(req.query.lng) || parseFloat(req.query.lon) || parseFloat(req.query.longitude) || null;
    if (lat == null || lng == null) {
      const { data: occ } = await supabaseAdmin
        .from('HomeOccupancy')
        .select('home_id')
        .eq('user_id', viewerId)
        .eq('is_active', true).or(notEndedYet())
        .order('created_at', { ascending: true })
        .limit(1)
        .maybeSingle();
      if (occ?.home_id) {
        const { data: h } = await supabaseAdmin
          .from('Home')
          .select('location, map_center_lat, map_center_lng')
          .eq('id', occ.home_id)
          .maybeSingle();
        const pt = h ? parsePostGISPoint(h.location) : null;
        lat = pt?.latitude ?? (h?.map_center_lat != null ? Number(h.map_center_lat) : null);
        lng = pt?.longitude ?? (h?.map_center_lng != null ? Number(h.map_center_lng) : null);
      }
    }
    const center = Number.isFinite(lat) && Number.isFinite(lng) ? { lat, lng } : null;

    // 1) The published businesses that hold what was typed: in their name, kind, items, description or town, wherever
    // they are (services/businessDiscovery/textSearch.js).
    let rows = [];
    let unread = false;
    try {
      rows = await businessesByText({ q: queryText, center, towns: true, limit: safeOffset + safeLimit });
    } catch (searchErr) {
      logger.error('Business discover search error', { error: searchErr.message });
      unread = true;
    }
    const pageRows = rows.slice(safeOffset, safeOffset + safeLimit);

    // 2) Which of them the person follows, and the server's word that it showed them the ones that take orders (saleOrigin)
    const ids = pageRows.map((b) => b.business_user_id);
    const [{ data: follows }, marks] = ids.length ? await Promise.all([
      supabaseAdmin.from('BusinessFollow').select('business_user_id').eq('user_id', viewerId).in('business_user_id', ids),
      // The apps say of a shop found here that it came from "search", so it is marked for that word too.
      require('../services/businessCommerce/saleOrigin').marksOf(ids, { channels: ['global_search', 'search'], userId: viewerId }),
    ]) : [{ data: [] }, new Map()];
    const followingSet = new Set((follows || []).map((f) => f.business_user_id));

    const result = pageRows.map((b) => ({
      id: b.business_user_id,
      username: b.username,
      name: b.name,
      profile_picture_url: b.profile_picture_url,
      city: b.primary_city || null,
      state: b.primary_state || null,
      average_rating: b.average_rating || 0,
      review_count: b.review_count || 0,
      // The apps print this under the name as it is, so it is the kind of business in words, not the legal type's key.
      business_type: inWords(b.categories?.[0]) || LEGAL_TYPE_IN_WORDS[b.business_type] || null,
      categories: b.categories || [],
      description: b.description || null,
      public_phone: b.public_phone || null,
      website: b.website || null,
      following: followingSet.has(b.business_user_id),
      ...(marks.has(b.business_user_id) ? { origin_marks: marks.get(b.business_user_id) } : {}),
    }));

    // Optional catalog listings for Universal Search (when `include_listings=1` and `business_map` is on).
    let listings;
    if (req.query.include_listings === '1' && safeOffset === 0 && await businessMapOn(req.user)) {
      try {
        const { listingsFor } = require('../services/businessMap/suggest');
        listings = await listingsFor({ q: queryText, center, businesses: rows, limit: safeLimit });
      } catch (listErr) {
        logger.warn('Business discover catalog listings failed (non-critical)', { error: listErr.message });
      }
    }

    // Without the businesses on Pantopus the listings still answer; with neither, the apps offer to try again.
    if (unread && !listings?.length) return res.status(500).json({ error: 'Failed to search businesses' });
    res.json(listings !== undefined ? { businesses: result, listings } : { businesses: result });
  } catch (err) {
    logger.error('Business discover error', { error: err.message });
    res.status(500).json({ error: 'Failed to search businesses' });
  }
});


const BUSINESS_UNREAD = "This business couldn't be loaded right now. Please try again.";

// What anyone outside a business may see of its account row and profile (GET /:businessId). The account
// row's email and phone appear only when its own show_email / show_phone say so.
const PUBLIC_BUSINESS_USER_FIELDS = ['id', 'username', 'name', 'profile_picture_url', 'cover_photo_url', 'bio',
  'tagline', 'social_links', 'account_type', 'verified', 'city', 'state', 'average_rating', 'review_count',
  'followers_count', 'gigs_completed', 'created_at'];
// What only the server uses of a profile row: the business's own team doesn't get it either.
const INTERNAL_PROFILE_FIELDS = ['personal_user_id', 'mailing_address_id', 'fee_override_pct', 'verified_by',
  'reminder_count', 'avg_response_calc_at', 'founding_benefit_expires_at', 'default_margin_pct',
  'assistant_paused_at', 'assistant_resumed_at'];
const PRIVATE_PROFILE_FIELDS = [...INTERNAL_PROFILE_FIELDS, 'commerce_settings'];

function publicBusinessUser(user) {
  const out = {};
  for (const field of PUBLIC_BUSINESS_USER_FIELDS) if (user[field] !== undefined) out[field] = user[field];
  if (user.show_email && !isInternalBusinessEmail(user.email)) out.email = user.email;
  if (user.show_phone) out.phone_number = user.phone_number;
  return out;
}

// The profile row for its team, without what only the server uses. The number its missed-order texts go to is only for
// those who may change the ordering settings, as in businessCommerce/settings.js teamView.
function teamProfile(profile, mayChangeSettings) {
  if (!profile) return profile;
  const out = { ...profile };
  for (const field of INTERNAL_PROFILE_FIELDS) delete out[field];
  if (out.attributes) out.attributes = teamAttributes(out.attributes);
  if (out.commerce_settings) {
    // Local requests have a screen of their own, for those who answer quotes (routes/localRequests.js).
    const { local_requests: _choices, ...settings } = out.commerce_settings;
    out.commerce_settings = settings;
  }
  if (!mayChangeSettings && out.commerce_settings) {
    const { sms_alert_phone_e164: _number, ...settings } = out.commerce_settings;
    out.commerce_settings = settings;
  }
  return out;
}

/**
 * GET /:businessId — Get business details (admin or public)
 *
 * Team members get the full rows (the profile as teamProfile has it). Anyone else gets the public view in the same
 * shape, because the apps render a crew page from it.
 */
router.get('/:businessId', verifyToken, async (req, res) => {
  try {
    const { businessId } = req.params;
    const userId = req.user.id;

    // Check access
    const access = await checkBusinessPermission(businessId, userId);

    // Get User row
    const { data: bizUser, error: userErr } = await supabaseAdmin
      .from('User')
      .select('*')
      .eq('id', businessId)
      .eq('account_type', 'business')
      .maybeSingle();

    // An id that isn't one names no business; any other failed read is one to retry.
    if (userErr && userErr.code !== '22P02') return res.status(503).json({ error: BUSINESS_UNREAD });
    if (!bizUser) {
      return res.status(404).json({ error: 'Business not found' });
    }

    // Get profile
    const { data: profile, error: profileErr } = await supabaseAdmin
      .from('BusinessProfile')
      .select('*')
      .eq('business_user_id', businessId)
      .maybeSingle();

    // Get locations
    const { data: locations, error: locationsErr } = await supabaseAdmin
      .from('BusinessLocation')
      .select('*')
      .eq('business_user_id', businessId)
      .eq('is_active', true)
      .order('sort_order');
    // Without them a published business would read as not published, or as one with no address.
    if (profileErr || locationsErr) return res.status(503).json({ error: BUSINESS_UNREAD });

    if (!access.hasAccess) {
      // A business that isn't published is not there for outsiders, as on the public page.
      if (!profile?.is_published) {
        return res.status(404).json({ error: 'Business not found' });
      }
      // Never the account's private columns (date of birth, address, Stripe id, security settings), the
      // owner's personal-account link, internal fees, or a home-based business's exact point and street.
      const publicLocations = (locations || []).map(toPublicBusinessLocation);
      let publicProfile = null;
      if (profile) {
        publicProfile = { ...profile };
        for (const field of PRIVATE_PROFILE_FIELDS) delete publicProfile[field];
        if (publicProfile.attributes) publicProfile.attributes = withoutServerKeys(publicProfile.attributes);
        publicProfile.service_area = publicServiceArea(publicProfile.service_area);
        publicProfile.primary_location = publicLocations.find((l) => l.is_primary) || publicLocations[0] || null;
      }
      // "Ask for a quote", for this signed-in person (the apps read the page's services signed out); its booking page
      // and live Business Moments, as on the public profile (business-discovery-map CONTRACT §11).
      const [canAsk, takesPayments, booking, live] = await Promise.all([
        askForQuote.canAskQuote({ businessId, businessType: profile.business_type, viewerId: userId }),
        require('../services/businessMoney/payLinks').takesPayments(businessId, profile),
        ...businessCardExtras(businessId, userId),
      ]);
      return res.json({
        business: publicBusinessUser(bizUser),
        profile: publicProfile,
        locations: publicLocations,
        access: { hasAccess: false, isOwner: false, role_base: null },
        can_ask_quote: canAsk,
        // Whether its counter (GET /api/pay-links/b/:username) is open; null when that couldn't be read.
        takes_payments: takesPayments,
        booking,
        active_moments: live,
      });
    }

    // Parse PostGIS points
    for (const loc of (locations || [])) {
      if (loc.location) {
        loc.location = parsePostGISPoint(loc.location);
      }
    }

    // Set primary_location_id on profile if available
    if (profile) {
      profile.primary_location = (locations || []).find(l => l.is_primary) || (locations || [])[0] || null;
    }

    // A business made with its owner's own email shows that email, not its internal account address.
    if (isInternalBusinessEmail(bizUser.email)) bizUser.email = businessContactEmail(bizUser.email, profile?.public_email);
    // What stands for a proven phone number, the payment company's number for the account and how it is secured never leave the server.
    for (const field of ['phone_e164_hash', 'stripe_customer_id', 'security_prefs', 'sessions_valid_after', 'date_of_birth', 'identity_verified_at', 'identity_check']) delete bizUser[field];

    // A check that fails answers false: the number stays out then too.
    const mayChangeSettings = access.isOwner || await hasPermission(businessId, userId, 'catalog.manage');

    res.json({
      business: bizUser,
      profile: teamProfile(profile, mayChangeSettings) || null,
      locations: locations || [],
      access: {
        hasAccess: access.hasAccess,
        isOwner: access.isOwner,
        role_base: access.membership?.role_base || null,
      },
    });
  } catch (err) {
    logger.error('Get business error', { error: err.message, businessId: req.params.businessId });
    res.status(500).json({ error: 'Failed to fetch business' });
  }
});


/**
 * GET /:businessId/dashboard — Dashboard aggregate
 */
const DASHBOARD_UNAVAILABLE = 'Business dashboard could not be loaded right now. Please retry.';
router.get('/:businessId/dashboard', verifyToken, async (req, res) => {
  try {
    const { businessId } = req.params;
    const userId = req.user.id;

    const access = await getUserAccess(businessId, userId);
    if (!access.hasAccess) {
      return res.status(403).json({ error: 'No access to this business' });
    }

    // Parallel fetch. maybeSingle: a missing row is an answer (null), not a failed read to retry.
    const results = await Promise.all([
      supabaseAdmin.from('User').select('id, username, name, email, profile_picture_url, cover_photo_url, bio, tagline, average_rating, review_count, account_type, gigs_completed, created_at').eq('id', businessId).maybeSingle(),
      supabaseAdmin.from('BusinessProfile').select('*').eq('business_user_id', businessId).maybeSingle(),
      supabaseAdmin.from('BusinessLocation').select('*').eq('business_user_id', businessId).eq('is_active', true).order('sort_order'),
      // Firewall-safe: use BusinessSeat (no user data leaked)
      supabaseAdmin.from('BusinessSeat').select(`
        id, display_name, display_avatar_file_id, role_base, contact_method,
        is_active, invite_status, created_at
      `).eq('business_user_id', businessId).eq('is_active', true).order('created_at'),
      supabaseAdmin.from('BusinessCatalogItem').select('id, name, kind, status, is_featured, price_cents, price_max_cents, price_unit, currency, sort_order', { count: 'exact' }).eq('business_user_id', businessId).neq('status', 'archived').order('sort_order').order('id').limit(50),
      supabaseAdmin.from('BusinessPage').select('id, slug, title, is_default, published_revision, draft_revision').eq('business_user_id', businessId).order('nav_order'),
    ]);
    // Missing reads must not become empty collections or an incomplete setup checklist.
    if (results.some((result) => result.error)) {
      return res.status(503).json({ error: DASHBOARD_UNAVAILABLE });
    }
    const [{ data: bizUser }, { data: profile }, { data: locations }, { data: teamMembers },
      { data: catalogItems, count: catalogTotal }, { data: pages }] = results;
    // A business without a profile row still loads as before (profile null), so its team keeps the other tabs.
    if (!bizUser) return res.status(404).json({ error: 'Business not found' });

    const locationIds = (locations || []).map((location) => location.id);
    const hoursRead = locationIds.length > 0
      ? Promise.resolve(supabaseAdmin.from('BusinessHours').select('id', { count: 'exact', head: true })
        .in('location_id', locationIds))
      : Promise.resolve({ count: 0 });
    const [hoursResult, profileCompleteness] = await Promise.all([
      hoursRead,
      calculateProfileCompleteness(businessId, { profile, locations: locations || [], user: bizUser, hoursRead }),
    ]);
    if (hoursResult.error) return res.status(503).json({ error: DASHBOARD_UNAVAILABLE });
    const hasHours = (hoursResult.count || 0) > 0;

    // Parse PostGIS
    for (const loc of (locations || [])) {
      if (loc.location) loc.location = parsePostGISPoint(loc.location);
    }

    // Self-attestation records the owner's claim; only reviewed verification
    // completes this step, matching the dashboard's verified badge.
    const businessVerified = profile?.verification_status === VERIFICATION_STATUSES.DOCUMENT_VERIFIED
      || profile?.verification_status === VERIFICATION_STATUSES.GOVERNMENT_VERIFIED;

    // Build onboarding checklist
    const checklist = [
      { key: 'account_created', done: true, label: 'Create business account', action: null },
      { key: 'location_added', done: (locations || []).length > 0, label: 'Add a location', action: '/locations' },
      { key: 'hours_set', done: hasHours, label: 'Set business hours', action: '/locations' },
      { key: 'logo_uploaded', done: !!profile?.logo_file_id, label: 'Upload a logo', action: '/profile' },
      { key: 'description_written', done: !!(profile?.description && profile.description.length >= 50), label: 'Write a description (50+ chars)', action: '/profile' },
      { key: 'catalog_item_added', done: (catalogItems || []).length > 0, label: 'Add a service or product', action: '/catalog' },
      { key: 'business_verified', done: businessVerified, label: 'Verify your business', action: '/settings/verification' },
      { key: 'profile_published', done: profile?.is_published === true, label: 'Publish your profile', action: null },
    ];

    const completedCount = checklist.filter((c) => c.done).length;

    // A business made with its owner's own email shows that email, not its internal account address.
    if (bizUser && isInternalBusinessEmail(bizUser.email)) {
      bizUser.email = businessContactEmail(bizUser.email, profile?.public_email);
    }

    // The business's Wave F switch (business_insights_v2, evaluated for the business as every Wave F route does), so the
    // apps' navigation (Customers, Insights) can decide before Insights loads.
    const insightsV2 = await businessInsights.v2On(businessId).catch(() => false);
    const { locationPlan } = require('../services/businessMoney/locationPlan');
    // Storefront ordering (Wave D): the ordering settings as this member may see them, and, for those who run the
    // order queue, how many orders wait to be accepted. Left out when they can't be read; the rest still loads.
    const can = (permission) => access.isOwner || (access.permissions || []).includes(permission);
    const commerce = await require('../services/businessCommerce/orders').dashboardKeys(businessId, {
      orders: can('orders.manage'),
      bookings: can('bookings.manage'),
      crewDays: can('profile.edit'),
      settings: { manage: can('catalog.manage'), money: can('finance.manage'), pause: can('orders.manage') },
    }).catch((err) => {
      logger.warn('Business dashboard: ordering keys unread', { businessId, error: err.message });
      return {};
    });
    // POS live sync (Wave D): the providers this business has connected, for those who may edit its catalog. Left
    // out when it can't be read.
    const posSummary = can('catalog.edit')
      ? await require('../services/posSync').summaryFor(businessId).catch((err) => {
        logger.warn('Business dashboard: POS connections unread', { businessId, error: err.message });
        return null;
      })
      : null;

    res.json({
      business: bizUser,
      profile: teamProfile(profile, can('catalog.manage')),
      locations: (locations || []).map((location) => ({
        ...location,
        location_plan: locationPlan(location, can('finance.view')),
      })),
      team: teamMembers || [],
      catalog: catalogItems || [],
      // How many there are: `catalog` is the first 50.
      catalog_total: catalogTotal ?? (catalogItems || []).length,
      pages: pages || [],
      verification_status: profile?.verification_status || 'unverified',
      features: { insights_v2: insightsV2 === true },
      ...commerce,
      ...(posSummary ? { pos_connections_summary: posSummary } : {}),
      access: {
        hasAccess: access.hasAccess,
        isOwner: access.isOwner,
        role_base: access.membership?.role_base || null,
        permissions: access.permissions,
      },
      onboarding: {
        checklist,
        completed_count: completedCount,
        total_count: 8,
        profile_completeness: profileCompleteness,
      },
    });
  } catch (err) {
    logger.error('Business dashboard error', { error: err.message, businessId: req.params.businessId });
    // A failed access or completeness read (503) is worth a retry; anything else is a server error.
    if (err.statusCode === 503) return res.status(503).json({ error: DASHBOARD_UNAVAILABLE });
    res.status(500).json({ error: 'Failed to fetch dashboard' });
  }
});


/**
 * GET /:businessId/needs-you — what waits for this member at this business, the nearest deadline first
 * (services/businessNeedsYou.js). Each row by their permissions as they are now.
 */
router.get('/:businessId/needs-you', verifyToken, async (req, res) => {
  res.set('Cache-Control', 'private, no-store');
  try {
    const { businessId } = req.params;
    const access = await getUserAccess(businessId, req.user.id);
    if (!access.hasAccess) return res.status(403).json({ error: 'No access to this business' });
    return res.json(await require('../services/businessNeedsYou').needsYou({ businessId, user: req.user, access }));
  } catch (err) {
    logger.error('Business needs-you error', { error: err.message, businessId: req.params.businessId });
    return res.status(503).json({ error: 'We couldn’t check what needs you just now. Try again.' });
  }
});


/**
 * PATCH /:businessId — Update business profile
 */
router.patch('/:businessId', verifyToken, validate(updateBusinessSchema), async (req, res) => {
  try {
    const { businessId } = req.params;
    const userId = req.user.id;

    const access = await checkBusinessPermission(businessId, userId, 'profile.edit');
    if (!access.hasAccess) {
      return res.status(403).json({ error: 'No permission to edit profile' });
    }

    const body = req.body;

    // Separate User-level fields from BusinessProfile fields
    const userFields = {};
    const profileFields = {};

    if (body.name !== undefined) userFields.name = body.name;
    if (body.tagline !== undefined) userFields.tagline = body.tagline;

    // A rename can't take a verified business's name at an address the two share: the address check refuses a
    // page made with that name there, and making it under another name first must not get around that. Saving
    // the name it already has is not a rename (the editors send the whole form).
    if (body.name !== undefined) {
      const { data: current } = await supabaseAdmin.from('User').select('name').eq('id', businessId).maybeSingle();
      if (!sameBusinessName(body.name, current?.name)) {
        const taken = await verifiedNameTakenAtOwnLocations(businessId, body.name);
        if (taken === 'taken') {
          return res.status(409).json({ error: VERIFIED_NAME_AT_ADDRESS, code: 'BUSINESS_NAME_AT_ADDRESS_VERIFIED' });
        }
        if (taken === 'unchecked') {
          return res.status(503).json({ error: "We couldn't check this name right now. Try again in a minute." });
        }
      }
    }
    if (body.bio !== undefined) userFields.bio = body.bio;

    for (const key of [
      'business_type', 'categories', 'description', 'public_email', 'public_phone',
      'website', 'social_links', 'founded_year', 'employee_count', 'service_area',
      'theme', 'attributes', 'is_published', 'active_from', 'active_until',
    ]) {
      if (body[key] !== undefined) profileFields[key] = body[key];
    }

    // A pop-up's dates, with the one that isn't being changed as it is saved.
    if (profileFields.active_from !== undefined || profileFields.active_until !== undefined) {
      const { data: saved, error: savedError } = await supabaseAdmin.from('BusinessProfile')
        .select('active_from, active_until').eq('business_user_id', businessId).maybeSingle();
      if (savedError) {
        logger.error('Error reading pop-up dates', { error: savedError.message });
        return res.status(500).json({ error: 'Failed to update profile' });
      }
      const dates = { ...saved, ...profileFields };
      const problem = popupWindowProblem(dates.active_from, dates.active_until);
      if (problem) return res.status(400).json({ error: problem });
    }

    // Publishing through this route follows POST /:businessId/publish, the door every app's Publish button uses: no
    // hard requirements. This route used to refuse until the profile met getPublishRequirements, which asks for a
    // map-pinned location that the create wizard's location never has and this route can't set, so the web
    // dashboard's Publish button stopped a business the wizard published fine. The requirements stay as guidance
    // (the draft reminder, profile completeness).
    // Saying "published" again of a page that is live isn't publishing it: the day it went live stays.
    if (profileFields.is_published === true) {
      const { data: live, error: liveError } = await supabaseAdmin.from('BusinessProfile')
        .select('is_published').eq('business_user_id', businessId).maybeSingle();
      if (liveError) {
        logger.error('Error reading whether the business is published', { error: liveError.message });
        return res.status(500).json({ error: 'Failed to update profile' });
      }
      if (live?.is_published !== true) profileFields.published_at = new Date().toISOString();
    }

    // Update User
    if (Object.keys(userFields).length > 0) {
      userFields.updated_at = new Date().toISOString();
      const { error } = await supabaseAdmin
        .from('User')
        .update(userFields)
        .eq('id', businessId);
      if (error) {
        logger.error('Error updating business user', { error: error.message });
        return res.status(500).json({ error: 'Failed to update business' });
      }
    }

    // The type the business had: its side effects (fee, nonprofit flag) run only when the type changes, since the
    // profile editors resend the same type with every save.
    let previousType = null;
    if (profileFields.business_type) {
      const { data: current } = await supabaseAdmin
        .from('BusinessProfile')
        .select('business_type')
        .eq('business_user_id', businessId)
        .maybeSingle();
      previousType = current?.business_type || null;
    }

    // The attributes a proof and the business file keep (catalog_ids, claim, file_overrides) are the server's: a
    // client's attributes replace the rest and never set or clear those.
    if (profileFields.attributes !== undefined) {
      const { data: current, error: attributesError } = await supabaseAdmin
        .from('BusinessProfile')
        .select('attributes')
        .eq('business_user_id', businessId)
        .maybeSingle();
      if (attributesError) {
        logger.error('Error reading business attributes', { error: attributesError.message });
        return res.status(500).json({ error: 'Failed to update profile' });
      }
      profileFields.attributes = keepServerKeys(current?.attributes, profileFields.attributes);
    }

    // Update BusinessProfile
    if (Object.keys(profileFields).length > 0) {
      profileFields.updated_at = new Date().toISOString();
      const { error } = await supabaseAdmin
        .from('BusinessProfile')
        .update(profileFields)
        .eq('business_user_id', businessId);
      if (error) {
        logger.error('Error updating business profile', { error: error.message });
        return res.status(500).json({ error: 'Failed to update profile' });
      }
    }

    // If business_type changed, apply entity-type side effects (fee override, nonprofit flags)
    if (profileFields.business_type && profileFields.business_type !== previousType) {
      applyEntityTypeSideEffects(businessId, profileFields.business_type, {
        actorUserId: userId,
        isTypeChange: true,
      }).catch((err) => {
        logger.error('Post-update entity type side effects failed', { businessId, error: err.message });
      });
    }

    await writeAuditLog(businessId, userId, 'update_profile', 'BusinessProfile', businessId, {
      fields: [...Object.keys(userFields), ...Object.keys(profileFields)],
    });

    // Recalculate profile completeness after profile mutation
    calculateAndStoreCompleteness(businessId).catch((err) => {
      logger.error('Post-update completeness calculation failed', { businessId, error: err.message });
    });

    // Fire neighborhood signal on first publish (non-blocking)
    if (profileFields.published_at) {
      generateNewBusinessSignal(businessId).catch((err) => {
        logger.error('Post-publish signal generation failed', { businessId, error: err.message });
      });
    }

    res.json({ message: 'Business updated' });
  } catch (err) {
    logger.error('Update business error', { error: err.message });
    res.status(500).json({ error: 'Failed to update business' });
  }
});

/**
 * POST /:businessId/publish — Publish business profile
 */
router.post('/:businessId/publish', verifyToken, async (req, res) => {
  try {
    const { businessId } = req.params;
    const userId = req.user.id;

    const access = await checkBusinessPermission(businessId, userId, 'profile.edit');
    if (!access.hasAccess) {
      return res.status(403).json({ error: 'No permission to publish profile' });
    }

    const now = new Date().toISOString();
    // One already live is left as it is (a second tap, a retry): the day it went live stays.
    const { error } = await supabaseAdmin
      .from('BusinessProfile')
      .update({
        is_published: true,
        published_at: now,
        updated_at: now,
      })
      .eq('business_user_id', businessId)
      .not('is_published', 'is', true);

    if (error) {
      logger.error('Publish business error', { error: error.message, businessId, userId });
      return res.status(500).json({ error: 'Failed to publish business profile' });
    }

    await writeAuditLog(businessId, userId, 'publish', 'BusinessProfile', businessId, {});

    // Fire neighborhood signal on publish (non-blocking, idempotent)
    generateNewBusinessSignal(businessId).catch((err) => {
      logger.error('Post-publish signal generation failed', { businessId, error: err.message });
    });

    res.json({ message: 'Business profile published' });
  } catch (err) {
    logger.error('Publish business exception', { error: err.message, businessId: req.params.businessId });
    res.status(500).json({ error: 'Failed to publish business profile' });
  }
});

/**
 * POST /:businessId/unpublish — Unpublish business profile
 */
router.post('/:businessId/unpublish', verifyToken, async (req, res) => {
  try {
    const { businessId } = req.params;
    const userId = req.user.id;

    const access = await checkBusinessPermission(businessId, userId, 'profile.edit');
    if (!access.hasAccess) {
      return res.status(403).json({ error: 'No permission to unpublish profile' });
    }

    const now = new Date().toISOString();
    const { error } = await supabaseAdmin
      .from('BusinessProfile')
      .update({
        is_published: false,
        updated_at: now,
      })
      .eq('business_user_id', businessId);

    if (error) {
      logger.error('Unpublish business error', { error: error.message, businessId, userId });
      return res.status(500).json({ error: 'Failed to unpublish business profile' });
    }

    await writeAuditLog(businessId, userId, 'unpublish', 'BusinessProfile', businessId, {});
    res.json({ message: 'Business profile unpublished' });
  } catch (err) {
    logger.error('Unpublish business exception', { error: err.message, businessId: req.params.businessId });
    res.status(500).json({ error: 'Failed to unpublish business profile' });
  }
});


/**
 * DELETE /:businessId — Delete business (owner only)
 */
router.delete('/:businessId', verifyToken, async (req, res) => {
  try {
    const { businessId } = req.params;
    const userId = req.user.id;
    if (Joi.string().uuid().validate(businessId).error) {
      return res.status(400).json({ error: 'Invalid business ID' });
    }

    // Authorization and every retirement write share one transaction. A
    // failed write must not report success or strand a partially closed crew.
    const { error } = await supabaseAdmin.rpc('retire_business_account', {
      p_business_id: businessId,
      p_actor_id: userId,
    });
    if (error) {
      if (error.code === '42501') {
        return res.status(403).json({ error: 'Only the owner can delete a business' });
      }
      logger.warn('Business deletion unavailable', { businessId, errorCode: error.code });
      return res.status(503).json({
        error: 'Business closure is temporarily unavailable. Please try again.',
        code: 'BUSINESS_DELETE_UNAVAILABLE',
      });
    }

    void require('../services/businessCommerce/orderEvents').teamChanged(businessId);
    await require('../services/campaignMoney/settlement').endAllOf(businessId);
    await writeAuditLog(businessId, userId, 'delete_business', 'User', businessId, {});

    res.json({ message: 'Business deleted' });
  } catch (err) {
    logger.error('Delete business error', { error: err.message });
    res.status(500).json({ error: 'Failed to delete business' });
  }
});


// ================================================================
//  LOCATIONS
// ================================================================

/**
 * POST /:businessId/validate-address — Validate a business address
 *
 * Runs the address through the Decision Engine pipeline without creating a
 * location. Returns the verdict so the frontend can route to the correct UI
 * (suite prompt, CMRA warning, conflict resolution, etc.).
 */
router.post('/:businessId/validate-address', verifyToken, addressValidationLimiter, validate(validateAddressSchema), async (req, res) => {
  try {
    const { businessId } = req.params;
    const userId = req.user.id;

    const access = await checkBusinessPermission(businessId, userId, 'locations.manage');
    if (!access.hasAccess) {
      return res.status(403).json({ error: 'No permission to manage locations' });
    }

    // Manual entry bypass — skip pipeline, return ok with manual_entry flag
    if (req.body.force_manual) {
      const manualVerdict = {
        canonical_address_id: null,
        normalized: {
          line1: req.body.address,
          line2: req.body.address2 || '',
          city: req.body.city,
          state: req.body.state || '',
          zip: req.body.zipcode || '',
          plus4: '',
        },
        coordinates: null,
        decision: {
          status: 'ok',
          business_location_type: 'unknown',
          capabilities: { map_pin: false, show_in_nearby: false, receive_mail: true, enable_payouts: false },
          required_verification: ['photo_verification'],
          manual_entry: true,
        },
        reasons: ['MANUAL_ENTRY'],
      };
      return res.json({ verdict: manualVerdict });
    }

    const verdict = await validateBusinessAddress({
      address: req.body.address,
      address2: req.body.address2 || '',
      city: req.body.city,
      state: req.body.state || '',
      zipcode: req.body.zipcode || '',
      country: req.body.country || 'US',
      place_id: req.body.place_id || null,
      location_intent: req.body.location_intent || null,
      business_user_id: businessId,
    });

    // Strip raw validation data — never expose to client
    delete verdict.raw_validation_response;

    res.json({ verdict });
  } catch (err) {
    logger.error('Validate address error', { error: err.message });
    res.status(500).json({ error: 'Failed to validate address' });
  }
});

/**
 * POST /:businessId/locations — Create a new business location
 *
 * Enhanced with the Business Address Decision Engine. Runs the address through
 * validation before persisting and stores decision metadata on the location.
 * Backward-compatible: existing clients that omit new fields still work.
 */
router.post('/:businessId/locations', verifyToken, validate(createLocationSchema), async (req, res) => {
  try {
    const { businessId } = req.params;
    const userId = req.user.id;

    const access = await checkBusinessPermission(businessId, userId, 'locations.manage');
    if (!access.hasAccess) {
      return res.status(403).json({ error: 'No permission to manage locations' });
    }

    const body = req.body;

    // ── Run Decision Engine ──────────────────────────────────
    const verdict = await validateBusinessAddress({
      address: body.address,
      address2: body.address2 || '',
      city: body.city,
      state: body.state || '',
      zipcode: body.zipcode || '',
      country: body.country || 'US',
      place_id: body.place_id || null,
      location_intent: intentOf(body),
      business_user_id: businessId,
    });

    const status = verdict.decision.status;

    // Block on hard failures
    if (['need_suite', 'undeliverable', 'service_error'].includes(status)) {
      return res.status(422).json({
        error: ADDRESS_REFUSALS[status],
        verdict: stripRawData(verdict),
      });
    }

    // Block CMRA/PO Box unless explicitly mailing_only (which should use /mailing-address)
    if (['cmra_detected', 'po_box'].includes(status)) {
      return res.status(422).json({
        error: ADDRESS_REFUSALS[status],
        verdict: stripRawData(verdict),
      });
    }

    // Block on conflicts: a home at the address, or a verified business with this business's name there. Other
    // businesses at the address don't block; an address isn't owned by whoever typed it first.
    if (status === 'conflict') {
      return res.status(409).json({
        error: conflictSentence(verdict),
        code: 'ADDRESS_CONFLICT',
        verdict: stripRawData(verdict),
      });
    }

    // Passthrough statuses: ok, mixed_use, high_risk, place_mismatch, low_confidence, multiple_matches
    // These allow creation but store the decision metadata for review.

    // ── Build location row ───────────────────────────────────
    const locationData = {
      business_user_id: businessId,
      label: body.label || 'Main',
      is_primary: body.is_primary || false,
      address: body.address,
      address2: body.address2 || null,
      city: body.city,
      state: body.state || null,
      zipcode: body.zipcode || null,
      country: body.country || 'US',
      phone: body.phone || null,
      email: body.email || null,
      // Decision engine fields
      address_id: verdict.canonical_address_id || null,
      address_hash: computeAddressHash(
        body.address, body.address2 || '', body.city,
        body.state || '', body.zipcode || '', body.country || 'US',
      ),
      location_type: verdict.decision.business_location_type || body.location_type || 'unknown',
      is_customer_facing: body.is_customer_facing ?? (verdict.decision.business_location_type === 'storefront'),
      decision_status: status,
      decision_reasons: verdict.decision.reasons || [],
      capabilities: verdict.decision.allowed_capabilities || { map_pin: false, show_in_nearby: false, receive_mail: true, enable_payouts: false },
      required_verification: verdict.decision.required_verification || [],
      location_verification_tier: provedTier(verdict),
      service_area: body.service_area || null,
      show_exact_location: body.show_exact_location === true,
    };

    // Use coordinates from decision engine, or fall back to client-provided / geocoded
    let resolvedProvider = body.geocode_provider || 'mapbox';
    let resolvedAccuracy = body.geocode_accuracy || 'address';
    if (verdict.coordinates) {
      locationData.location = formatLocationForDB(verdict.coordinates.lat, verdict.coordinates.lng);
      resolvedProvider = verdict.validation_provider || 'mapbox';
      resolvedAccuracy = verdict.geocode_accuracy || 'address';
    } else if (body.latitude != null && body.longitude != null) {
      locationData.location = formatLocationForDB(body.latitude, body.longitude);
    } else {
      const geo = verdict.town_coordinates ? null : pointOf(await geocodeAddress(body.address, body.city, body.state, body.zipcode, body.country));
      if (geo) {
        locationData.location = formatLocationForDB(geo.latitude, geo.longitude);
        resolvedProvider = 'mapbox';
        resolvedAccuracy = geo.granularity || 'address';
        logger.info('Server-side geocoding succeeded for new location', { businessId, lat: geo.latitude, lon: geo.longitude });
      } else {
        logger.warn('Geocoding returned no result — location will be invisible in map discovery', { businessId, address: body.address, city: body.city });
      }
    }

    // Hours are read in the location's own time zone (Discover's open state, the apps' profile).
    const coords = parsePostGISPoint(locationData.location);
    const town = verdict.town_coordinates;
    locationData.timezone = timezoneFromCoordinates(coords?.latitude ?? town?.lat, coords?.longitude ?? town?.lng, validTimezone(body.timezone));

    // Geocode provenance
    locationData.geocode_provider = resolvedProvider;
    locationData.geocode_mode = 'permanent';
    locationData.geocode_accuracy = resolvedAccuracy;
    locationData.geocode_place_id = body.geocode_place_id || null;
    locationData.geocode_source_flow = 'business_onboarding';
    locationData.geocode_created_at = new Date().toISOString();

    // A place with a hidden address is found at a point nearby, never its own.
    if (hidesAddress(locationData.location_type) && coords) locationData.display_location = nearbyPoint(coords);

    const { data: location, error } = await supabaseAdmin
      .from('BusinessLocation')
      .insert(locationData)
      .select()
      .single();

    if (error) {
      logger.error('Error creating location', { error: error.message });
      return res.status(500).json({ error: 'Failed to create location' });
    }

    // The first location is the main one, and one marked main takes the place of the last.
    const mainId = await settleMainLocation(businessId, locationData.is_primary ? location.id : null);
    if (mainId !== undefined) location.is_primary = location.id === mainId;

    if (location.location) {
      location.location = parsePostGISPoint(location.location);
    }

    await writeAuditLog(businessId, userId, 'create_location', 'BusinessLocation', location.id, { label: body.label });

    // Recalculate profile completeness after location mutation
    calculateAndStoreCompleteness(businessId).catch((err) => {
      logger.error('Post-location-create completeness calculation failed', { businessId, error: err.message });
    });

    res.status(201).json({ location, verdict: stripRawData(verdict) });
  } catch (err) {
    logger.error('Create location error', { error: err.message });
    res.status(500).json({ error: 'Failed to create location' });
  }
});


router.get('/:businessId/locations', verifyToken, async (req, res) => {
  try {
    const { businessId } = req.params;
    const userId = req.user.id;

    const access = await checkBusinessPermission(businessId, userId, 'locations.view');
    if (!access.hasAccess) {
      return res.status(403).json({ error: 'No access' });
    }

    const { data: locations, error } = await supabaseAdmin
      .from('BusinessLocation')
      .select('*')
      .eq('business_user_id', businessId)
      .eq('is_active', true)
      .order('sort_order');

    if (error) {
      logger.error('Error fetching locations', { error: error.message });
      return res.status(500).json({ error: 'Failed to fetch locations' });
    }

    for (const loc of (locations || [])) {
      if (loc.location) loc.location = parsePostGISPoint(loc.location);
    }

    res.json({ locations: locations || [] });
  } catch (err) {
    logger.error('Get locations error', { error: err.message });
    res.status(500).json({ error: 'Failed to fetch locations' });
  }
});


router.patch('/:businessId/locations/:locationId', verifyToken, validate(updateLocationSchema), async (req, res) => {
  try {
    const { businessId, locationId } = req.params;
    const userId = req.user.id;

    const access = await checkBusinessPermission(businessId, userId, 'locations.edit');
    if (!access.hasAccess) {
      return res.status(403).json({ error: 'No permission to edit locations' });
    }

    const body = req.body;

    // As it is saved: to see what changes, to check a changed address again, and its geocode_mode, which guards
    // verified coordinates.
    const { data: existingLoc, error: existingError } = await supabaseAdmin
      .from('BusinessLocation')
      .select('id, is_active, geocode_mode, address, address2, city, state, zipcode, country, location, display_location, timezone, '
        + 'location_type, show_exact_location')
      .eq('id', locationId)
      .eq('business_user_id', businessId)
      .maybeSingle();
    if (existingError) {
      logger.error('Error reading location to update', { error: existingError.message });
      return res.status(500).json({ error: 'Failed to update location' });
    }
    if (!existingLoc) return res.status(404).json({ error: 'Location not found' });

    const updateData = { updated_at: new Date().toISOString() };
    for (const key of ['label', 'is_primary', 'address', 'address2', 'city', 'state', 'zipcode', 'country', 'timezone', 'phone',
      'email', 'is_active', 'is_customer_facing', 'show_exact_location', 'service_area']) {
      if (body[key] !== undefined) updateData[key] = body[key];
    }

    // CRIT-01, the edit half: creating a location ran the address decision
    // engine (household conflict included), but PATCH persisted whatever
    // address it was handed. Create a storefront at your own address, then
    // edit it to a stranger's verified home — two requests, no probe, and
    // their address published with an exact map pin. Any address-field change
    // now takes the same gate as create, and so does an edit that would show an
    // address that was hidden (another type, the exact point, a removed one back).
    const addressFieldChanged = ['address', 'address2', 'city', 'state', 'zipcode']
      .some((f) => f in body && (body[f] ?? '') !== (existingLoc[f] ?? ''));
    const { type: newType, morePublic } = visibilityChange(existingLoc, body);
    // A field sent empty (a suite taken off) is empty, not the saved one.
    const full = Object.fromEntries(['address', 'address2', 'city', 'state', 'zipcode'].map((f) => [f, (f in body ? body[f] : existingLoc[f]) ?? '']));
    const country = body.country || existingLoc.country || 'US';
    let verdict = null;
    if (addressFieldChanged || morePublic) {
      verdict = await validateBusinessAddress({
        ...full,
        country,
        place_id: body.place_id || null,
        location_intent: intentOf(body) || intentOf(existingLoc),
        business_user_id: businessId,
      });
      const verdictStatus = verdict?.decision?.status;
      if (verdictStatus === 'conflict') {
        return res.status(409).json({ error: conflictSentence(verdict), code: 'ADDRESS_CONFLICT' });
      }
      // Same hard-failure set the create route refuses.
      if (['need_suite', 'undeliverable', 'service_error', 'cmra_detected', 'po_box'].includes(verdictStatus)) {
        return res.status(422).json({
          error: ADDRESS_REFUSALS[verdictStatus],
          code: 'ADDRESS_REJECTED',
          reason: verdictStatus,
        });
      }
      updateData.decision_status = verdictStatus;
      updateData.decision_reasons = verdict.decision.reasons || [];
      updateData.capabilities = verdict.decision.allowed_capabilities;
      updateData.required_verification = verdict.decision.required_verification || [];
    }
    if (addressFieldChanged) {
      // What was proved about the old address says nothing about the new one.
      updateData.address_id = verdict.canonical_address_id || null;
      updateData.address_hash = computeAddressHash(full.address, full.address2, full.city, full.state, full.zipcode, country);
      updateData.location_verification_tier = provedTier(verdict);
      updateData.verified_at = null;
    }
    if (newType) {
      updateData.location_type = newType;
      if (body.is_customer_facing === undefined) updateData.is_customer_facing = newType === 'storefront';
      // Hiding an address never waits for a check, and hides the exact point unless the owner asks for it.
      if (hidesAddress(newType)) {
        if (body.show_exact_location === undefined) updateData.show_exact_location = false;
        if (!verdict) {
          updateData.capabilities = { map_pin: false, show_in_nearby: false, receive_mail: true, enable_payouts: false };
          updateData.required_verification = [newType === 'mailing_only' ? 'NONE' : 'PHONE'];
        }
      }
    }

    // A new address moves the point: to where the address check found it, else the sent one, also when the old one was
    // verified: that said where the old address is. A point sent without a new address moves it too, but never verified
    // coordinates, and neither does another suite in the same building. The create wizard's location has no point until its
    // owner says what it is (it may be a home), and then gets the one the check found.
    const sent = body.latitude != null && body.longitude != null ? { latitude: body.latitude, longitude: body.longitude } : null;
    const checked = verdict?.coordinates && (addressFieldChanged || (!existingLoc.location && !sent))
      ? { latitude: verdict.coordinates.lat, longitude: verdict.coordinates.lng } : null;
    let moved = checked || sent;
    // The same address spelled another way (capitals, "St" for "Street") is the same place.
    const placeOf = (a, of) => computeAddressHash(a.address, null, a.city, a.state, a.zipcode, of);
    const elsewhere = placeOf(full, country) !== placeOf(existingLoc, existingLoc.country || 'US');
    // A place that moved and wasn't found by the check is looked up; one that has no point yet gets one when its address
    // is sent again as it is.
    if (!moved && (elsewhere || !existingLoc.location) && ['address', 'city', 'state', 'zipcode'].some((f) => body[f])) {
      moved = verdict?.town_coordinates ? null : pointOf(await geocodeAddress(full.address, full.city, full.state, full.zipcode, country));
    }
    let locationChanging = false;
    // Only its town was found: where the old address was says nothing about the new one, so it has no point for now.
    const pointless = !moved && elsewhere && Boolean(existingLoc.location);
    if (pointless) {
      Object.assign(updateData, { location: null, display_location: null, geocode_accuracy: verdict?.geocode_accuracy || null });
    }
    if (moved) {
      const block = elsewhere ? { blocked: false } : shouldBlockCoordinateOverwrite(existingLoc, { geocode_mode: 'permanent' }, 'PATCH /api/businesses/:id/locations/:locationId');
      if (block.blocked) {
        logger.warn('BusinessLocation coordinate overwrite blocked', { businessId, locationId, reason: block.reason });
      } else {
        locationChanging = true;
        updateData.location = formatLocationForDB(moved.latitude, moved.longitude);
        updateData.geocode_provider = (checked ? verdict.validation_provider : body.geocode_provider) || 'mapbox';
        updateData.geocode_accuracy = (checked ? verdict.geocode_accuracy : body.geocode_accuracy) || 'address';
        updateData.geocode_mode = 'permanent';
        updateData.geocode_place_id = body.geocode_place_id || null;
        updateData.geocode_source_flow = 'business_location_edit';
        updateData.geocode_created_at = new Date().toISOString();
      }
    }
    const point = locationChanging ? moved : pointless ? null : parsePostGISPoint(existingLoc.location);

    // The nearby point a place with a hidden address is found at: a new one only when it moved or has none, since
    // several points around one home would give the home away.
    if (hidesAddress(newType || existingLoc.location_type) && point && (locationChanging || !existingLoc.display_location)) {
      updateData.display_location = nearbyPoint(point);
    }

    // A missing time zone is filled from the coordinates, and a moved location's zone follows its new coordinates
    // unless the saved zone still applies there. A zone sent in the body is left as sent.
    if (!('timezone' in body)) {
      const savedZone = validTimezone(existingLoc.timezone);
      const coords = locationChanging || !savedZone ? point : null;
      const zone = coords && timezoneFromCoordinates(coords.latitude, coords.longitude, savedZone);
      if (zone && zone !== existingLoc.timezone) updateData.timezone = zone;
    }

    const { data: location, error } = await supabaseAdmin
      .from('BusinessLocation')
      .update(updateData)
      .eq('id', locationId)
      .eq('business_user_id', businessId)
      .select()
      .single();

    if (error) {
      logger.error('Error updating location', { error: error.message });
      return res.status(500).json({ error: 'Failed to update location' });
    }

    if (body.is_primary !== undefined || body.is_active !== undefined) {
      const mainId = await settleMainLocation(businessId, body.is_primary ? locationId : null);
      if (mainId !== undefined) location.is_primary = location.id === mainId;
    }

    if (location?.location) {
      location.location = parsePostGISPoint(location.location);
    }

    // Customers with a booking there hear the new address; the answer doesn't wait for it.
    if (['address', 'address2', 'city', 'state', 'zipcode'].some((field) => field in body)) {
      void require('../services/scheduling/bookingPlace').tellOfNewAddress(businessId, existingLoc, location);
    }

    // Which fields changed, never what they say.
    await writeAuditLog(businessId, userId, 'update_location', 'BusinessLocation', locationId, {
      label: location.label, fields: Object.keys(body),
    });

    // Recalculate profile completeness after location mutation
    calculateAndStoreCompleteness(businessId).catch((err) => {
      logger.error('Post-location-update completeness calculation failed', { businessId, error: err.message });
    });

    res.json({ location });
  } catch (err) {
    logger.error('Update location error', { error: err.message });
    res.status(500).json({ error: 'Failed to update location' });
  }
});


router.delete('/:businessId/locations/:locationId', verifyToken, async (req, res) => {
  try {
    const { businessId, locationId } = req.params;
    const userId = req.user.id;

    const access = await checkBusinessPermission(businessId, userId, 'locations.manage');
    if (!access.hasAccess) {
      return res.status(403).json({ error: 'No permission to manage locations' });
    }

    // Soft-delete
    const { data: removed, error } = await supabaseAdmin
      .from('BusinessLocation')
      .update({ is_active: false, updated_at: new Date().toISOString() })
      .eq('id', locationId)
      .eq('business_user_id', businessId)
      .select('id, label')
      .maybeSingle();

    if (error) {
      logger.error('Error deleting location', { error: error.message });
      return res.status(500).json({ error: 'Failed to delete location' });
    }
    if (!removed) return res.status(404).json({ error: 'Location not found' });

    // When it was the main one, the next takes its place.
    await settleMainLocation(businessId);
    calculateAndStoreCompleteness(businessId).catch((err) => {
      logger.error('Post-location-delete completeness calculation failed', { businessId, error: err.message });
    });
    await writeAuditLog(businessId, userId, 'delete_location', 'BusinessLocation', locationId, { label: removed.label });
    // What was sold only there is sold nowhere now: the owner is told, and chooses. The location is gone either way.
    const unsold = await soldAt.leftWithout(businessId, locationId).catch((err) => {
      logger.warn('Items of a deleted location unread', { businessId, error: err.message });
      return 0;
    });
    // Orders waiting there keep that address: their buyers still go there, so the shop is told. Null: nobody could tell.
    const openOrders = await soldAt.openOrdersAt(businessId, locationId).catch((err) => {
      logger.warn('Open orders of a deleted location unread', { businessId, error: err.message });
      return null;
    });
    res.json({ message: 'Location deleted', items_sold_nowhere: unsold, open_orders: openOrders });
  } catch (err) {
    logger.error('Delete location error', { error: err.message });
    res.status(500).json({ error: 'Failed to delete location' });
  }
});


/**
 * POST /:businessId/mailing-address — Set or replace the business mailing address
 *
 * Runs the Decision Engine for CMRA/PO Box detection (informational — does not
 * block creation). Stores the result in BusinessMailingAddress and links it
 * to BusinessProfile.
 */
router.post('/:businessId/mailing-address', verifyToken, validate(createMailingAddressSchema), async (req, res) => {
  try {
    const { businessId } = req.params;
    const userId = req.user.id;

    const access = await checkBusinessPermission(businessId, userId, 'locations.manage');
    if (!access.hasAccess) {
      return res.status(403).json({ error: 'No permission to manage locations' });
    }

    const body = req.body;

    // Run decision engine for CMRA/PO Box detection (informational only)
    const verdict = await validateBusinessAddress({
      address: body.address,
      address2: body.address2 || '',
      city: body.city,
      state: body.state,
      zipcode: body.zipcode,
      country: body.country || 'US',
      place_id: null,
      location_intent: 'MAILING_ONLY',
      business_user_id: businessId,
    });

    const mailingData = {
      business_user_id: businessId,
      address_id: verdict.canonical_address_id || null,
      address_line1: body.address,
      address_line2: body.address2 || '',
      city: body.city,
      state: body.state,
      postal_code: body.zipcode,
      country: body.country || 'US',
      is_cmra: verdict.decision.reasons.includes('CMRA_FLAG'),
      is_po_box: verdict.decision.reasons.includes('PO_BOX'),
      is_primary: true,
    };

    // The new one goes in before the old one goes: a save that fails leaves the business the address it had. Until the
    // old one is unmarked the newest is the one in use (GET reads it that way).
    const { data: mailingAddress, error } = await supabaseAdmin
      .from('BusinessMailingAddress')
      .insert(mailingData)
      .select()
      .single();

    if (error) {
      logger.error('Error creating mailing address', { error: error.message });
      return res.status(500).json({ error: 'Failed to create mailing address' });
    }

    const [{ error: oldError }, { error: linkError }] = await Promise.all([
      supabaseAdmin
        .from('BusinessMailingAddress')
        .update({ is_primary: false, updated_at: new Date().toISOString() })
        .eq('business_user_id', businessId)
        .eq('is_primary', true)
        .neq('id', mailingAddress.id),
      supabaseAdmin
        .from('BusinessProfile')
        .update({ mailing_address_id: mailingAddress.id, updated_at: new Date().toISOString() })
        .eq('business_user_id', businessId),
    ]);
    if (oldError || linkError) {
      logger.error('Mailing address saved but not settled', { businessId, error: (oldError || linkError).message });
    }

    await writeAuditLog(businessId, userId, 'create_mailing_address', 'BusinessMailingAddress', mailingAddress.id, {
      is_cmra: mailingData.is_cmra,
      is_po_box: mailingData.is_po_box,
    });

    res.status(201).json({ mailing_address: mailingAddress });
  } catch (err) {
    logger.error('Create mailing address error', { error: err.message });
    res.status(500).json({ error: 'Failed to create mailing address' });
  }
});


/** GET /:businessId/mailing-address — the one in use, for whoever may change it; null when none is saved. */
router.get('/:businessId/mailing-address', verifyToken, async (req, res) => {
  res.set('Cache-Control', 'private, no-store');
  try {
    const { businessId } = req.params;
    const access = await checkBusinessPermission(businessId, req.user.id, 'locations.manage');
    if (!access.hasAccess) {
      return res.status(403).json({ error: 'No permission to manage locations' });
    }
    const { data, error } = await supabaseAdmin
      .from('BusinessMailingAddress')
      .select('*')
      .eq('business_user_id', businessId)
      .eq('is_primary', true)
      .order('created_at', { ascending: false })
      .limit(1)
      .maybeSingle();
    if (error) {
      logger.error('Error reading mailing address', { error: error.message });
      return res.status(500).json({ error: 'Failed to load mailing address' });
    }
    res.json({ mailing_address: data || null });
  } catch (err) {
    logger.error('Read mailing address error', { error: err.message });
    res.status(500).json({ error: 'Failed to load mailing address' });
  }
});


// ================================================================
//  HOURS
// ================================================================

/**
 * PUT /:businessId/locations/:locationId/hours — Bulk set weekly hours
 */
router.put('/:businessId/locations/:locationId/hours', verifyToken, validate(weeklyHoursSchema), async (req, res) => {
  try {
    const { businessId, locationId } = req.params;
    const userId = req.user.id;

    // A malformed ID can't name a location, and the 503 below would tell the owner to retry it.
    if ([businessId, locationId].some((id) => Joi.string().uuid().validate(id).error)) {
      return res.status(404).json({ error: 'Location not found' });
    }

    const access = await checkBusinessPermission(businessId, userId, 'hours.edit', { throwOnError: true });
    if (!access.hasAccess) {
      return res.status(403).json({ error: 'No permission to edit hours' });
    }

    const problem = weeklyHoursProblem(req.body.hours);
    if (problem) return res.status(400).json({ error: problem });

    // Verify and lock the location, then replace the week in one transaction.
    // A failed insert keeps the old schedule; an identical retry keeps row IDs.
    const { data: hours, error } = await supabaseAdmin
      .rpc('replace_business_weekly_hours', {
        p_business_id: businessId,
        p_location_id: locationId,
        p_hours: req.body.hours,
      });

    if (error) {
      if (error.code === 'P0002') {
        return res.status(404).json({ error: 'Location not found' });
      }
      if (['22007', '22008', '22023', '23502', '23505', '23514'].includes(error.code)) {
        return res.status(400).json({ error: 'Enter valid hours without duplicate opening times for the same day.' });
      }
      logger.error('Error saving hours', { error: error.message });
      return res.status(503).json({ error: 'Hours could not be saved right now. Please try again.' });
    }

    // Recalculate profile completeness after hours mutation
    calculateAndStoreCompleteness(businessId).catch((err) => {
      logger.error('Post-hours-update completeness calculation failed', { businessId, error: err.message });
    });

    forgetPickupSlots(req.params.businessId);
    res.json({ hours: hours || [] });
  } catch (err) {
    logger.error('Set hours error', { error: err.message });
    res.status(503).json({ error: 'Hours could not be saved right now. Please try again.' });
  }
});


// These routes use the service client, so permission on the business alone
// does not scope a supplied location ID. Check both before reading or writing.
async function requireHoursLocation(req, res, permission) {
  const { businessId, locationId } = req.params;
  // A malformed ID can't name a location, and the 503s below would tell the owner to retry it.
  if ([businessId, locationId].some((id) => Joi.string().uuid().validate(id).error)) {
    res.status(404).json({ error: 'Location not found' });
    return false;
  }
  const access = await checkBusinessPermission(businessId, req.user.id, permission, { throwOnError: true });
  if (!access.hasAccess) {
    res.status(403).json({ error: 'No access to these hours' });
    return false;
  }

  const { data: location, error } = await supabaseAdmin
    .from('BusinessLocation')
    .select('id')
    .eq('id', locationId)
    .eq('business_user_id', businessId)
    .maybeSingle();
  if (error) {
    logger.error('Error checking hours location', { error: error.message });
    res.status(503).json({ error: 'Location access could not be checked right now. Please try again.' });
    return false;
  }
  if (!location) {
    res.status(404).json({ error: 'Location not found' });
    return false;
  }
  return true;
}

router.get('/:businessId/locations/:locationId/hours', verifyToken, async (req, res) => {
  try {
    const { locationId } = req.params;
    if (!await requireHoursLocation(req, res, 'hours.view')) return;

    const { data: hours, error } = await supabaseAdmin
      .from('BusinessHours')
      .select('*')
      .eq('location_id', locationId)
      .order('day_of_week');

    if (error) {
      logger.error('Error fetching hours', { error: error.message });
      return res.status(500).json({ error: 'Failed to fetch hours' });
    }

    res.json({ hours: hours || [] });
  } catch (err) {
    logger.error('Get hours error', { error: err.message });
    res.status(err.statusCode === 503 ? 503 : 500).json({ error: 'Failed to fetch hours. Please try again.' });
  }
});


/** The saved fields of a special day: closed, or named only, it keeps no times. */
const specialDayRow = (day) => ({
  label: day.label || null,
  open_time: day.is_closed ? null : (day.open_time || null),
  close_time: day.is_closed ? null : (day.close_time || null),
  is_closed: day.is_closed,
  notes: day.notes || null,
});

/** 409 for a date that already has special hours, with the dates, so the owner edits those instead. */
async function answerSpecialDayTaken(res, locationId, dates) {
  const { data } = await supabaseAdmin.from('BusinessSpecialHours').select('date').eq('location_id', locationId).in('date', dates).order('date');
  const taken = (data || []).map((row) => row.date);
  return res.status(409).json({
    error: taken.length > 1 ? 'Some of these days already have special hours. Change those instead.'
      : 'This day already has special hours. Change those instead.',
    code: 'SPECIAL_HOURS_EXIST',
    dates: taken,
  });
}

/**
 * POST /:businessId/locations/:locationId/special-hours — a holiday, or (with end_date) a run of days, one row a day and
 * all or none saved. Answers { specialHour, specialHours }: the first day, and every day.
 */
router.post('/:businessId/locations/:locationId/special-hours', verifyToken, validate(specialHoursSchema), async (req, res) => {
  try {
    const { businessId, locationId } = req.params;
    if (!await requireHoursLocation(req, res, 'hours.edit')) return;

    const body = req.body;
    const problem = specialDayProblem(body);
    if (problem) return res.status(400).json({ error: problem });
    const dates = datesBetween(body.date.slice(0, 10), body.end_date ? body.end_date.slice(0, 10) : null);
    if (!dates) return res.status(400).json({ error: `Choose an end date on or after the first day, up to ${MAX_SPECIAL_DAYS} days.` });

    const { data: saved, error } = await supabaseAdmin
      .from('BusinessSpecialHours')
      .insert(dates.map((date) => ({ location_id: locationId, date, ...specialDayRow(body) })))
      .select();

    if (error) {
      if (error.code === '23505') return answerSpecialDayTaken(res, locationId, dates);
      logger.error('Error creating special hours', { error: error.message });
      return res.status(500).json({ error: 'Failed to create special hours' });
    }

    const specialHours = [...(saved || [])].sort((x, y) => String(x.date).localeCompare(String(y.date)));
    await writeAuditLog(businessId, req.user.id, 'create_special_hours', 'BusinessLocation', locationId, {
      from: dates[0], to: dates[dates.length - 1], label: body.label || null, is_closed: body.is_closed,
    });
    forgetPickupSlots(req.params.businessId);
    res.status(201).json({ specialHour: specialHours[0], specialHours });
  } catch (err) {
    logger.error('Create special hours error', { error: err.message });
    res.status(err.statusCode === 503 ? 503 : 500).json({ error: 'Failed to create special hours. Please try again.' });
  }
});

/** PATCH /:businessId/locations/:locationId/special-hours/:shId — change one special day; what isn't sent stays. */
router.patch('/:businessId/locations/:locationId/special-hours/:shId', verifyToken, validate(updateSpecialHoursSchema), async (req, res) => {
  try {
    const { businessId, locationId, shId } = req.params;
    if (!await requireHoursLocation(req, res, 'hours.edit')) return;
    if (Joi.string().uuid().validate(shId).error) return res.status(404).json({ error: 'Special hours not found' });

    const { data: existing, error: readError } = await supabaseAdmin.from('BusinessSpecialHours')
      .select('id, date, label, open_time, close_time, is_closed, notes').eq('id', shId).eq('location_id', locationId).maybeSingle();
    if (readError) throw readError;
    if (!existing) return res.status(404).json({ error: 'Special hours not found' });

    const day = { ...existing, ...req.body };
    const problem = specialDayProblem(day);
    if (problem) return res.status(400).json({ error: problem });
    const [date] = datesBetween(String(day.date).slice(0, 10)) || [];
    if (!date) return res.status(400).json({ error: 'Choose a date.' });

    const { data: specialHour, error } = await supabaseAdmin.from('BusinessSpecialHours')
      .update({ date, ...specialDayRow(day) }).eq('id', shId).eq('location_id', locationId).select().maybeSingle();
    if (error) {
      if (error.code === '23505') return answerSpecialDayTaken(res, locationId, [date]);
      logger.error('Error updating special hours', { error: error.message });
      return res.status(500).json({ error: 'Failed to update special hours' });
    }
    if (!specialHour) return res.status(404).json({ error: 'Special hours not found' });

    await writeAuditLog(businessId, req.user.id, 'update_special_hours', 'BusinessLocation', locationId, { date, label: specialHour.label });
    forgetPickupSlots(req.params.businessId);
    res.json({ specialHour });
  } catch (err) {
    logger.error('Update special hours error', { error: err.message });
    res.status(err.statusCode === 503 ? 503 : 500).json({ error: 'Failed to update special hours. Please try again.' });
  }
});


router.get('/:businessId/locations/:locationId/special-hours', verifyToken, async (req, res) => {
  try {
    const { locationId } = req.params;
    if (!await requireHoursLocation(req, res, 'hours.view')) return;

    const { data: specialHours, error } = await supabaseAdmin
      .from('BusinessSpecialHours')
      .select('*')
      .eq('location_id', locationId)
      .order('date');

    if (error) {
      logger.error('Error fetching special hours', { error: error.message });
      return res.status(500).json({ error: 'Failed to fetch special hours' });
    }

    res.json({ specialHours: specialHours || [] });
  } catch (err) {
    logger.error('Get special hours error', { error: err.message });
    res.status(err.statusCode === 503 ? 503 : 500).json({ error: 'Failed to fetch special hours. Please try again.' });
  }
});


router.delete('/:businessId/locations/:locationId/special-hours/:shId', verifyToken, async (req, res) => {
  try {
    const { locationId, shId } = req.params;
    if (!await requireHoursLocation(req, res, 'hours.edit')) return;

    const { error } = await supabaseAdmin
      .from('BusinessSpecialHours')
      .delete()
      .eq('id', shId)
      .eq('location_id', locationId);

    if (error) {
      logger.error('Error deleting special hours', { error: error.message });
      return res.status(500).json({ error: 'Failed to delete special hours' });
    }

    forgetPickupSlots(req.params.businessId);
    res.json({ message: 'Special hours deleted' });
  } catch (err) {
    logger.error('Delete special hours error', { error: err.message });
    res.status(err.statusCode === 503 ? 503 : 500).json({ error: 'Failed to delete special hours. Please try again.' });
  }
});


// ================================================================
//  CATALOG
// ================================================================

const ITEM_GONE = "That item isn't in this catalog any more.";
const CATEGORY_GONE = "That category isn't in this catalog any more.";

// --- Categories ---

// A catalog create keeps its identity through an uncertain reply: the same client_request_id maps to one row id
// (scoped to the business and the sender), so a retry or a silent re-send answers with the row the first attempt made,
// and the table's primary key settles a race. Returns { row, replay } — replay when the row already existed.
const catalogRequestId = (kind, businessId, userId, requestId) => (requestId ? createHash('sha256')
  .update(`pantopus:${kind}:v1:${businessId.toLowerCase()}:${userId.toLowerCase()}:${requestId.toLowerCase()}`)
  .digest('hex').slice(0, 32) : null);
async function createCatalogRowOnce(table, id, row) {
  const read = async () => {
    const { data, error } = await supabaseAdmin.from(table).select().eq('id', id).maybeSingle();
    if (error) throw error;
    return data;
  };
  const existing = id ? await read() : null;
  if (existing) return { row: existing, replay: true };
  const { data, error } = await (id
    ? supabaseAdmin.from(table).upsert({ ...row, id }, { onConflict: 'id', ignoreDuplicates: true })
    : supabaseAdmin.from(table).insert(row))
    .select()
    .maybeSingle();
  if (error) throw error;
  if (data) return { row: data, replay: false };
  // A concurrent retry of the same create inserted it first.
  return { row: await read(), replay: true };
}

router.post('/:businessId/catalog/categories', verifyToken, validate(createCategoryRequestSchema), async (req, res) => {
  try {
    const { businessId } = req.params;
    const userId = req.user.id;

    const access = await checkBusinessPermission(businessId, userId, 'catalog.manage');
    if (!access.hasAccess) {
      return res.status(403).json({ error: 'No permission to manage catalog' });
    }

    const { client_request_id: requestId, ...fields } = req.body;
    let category;
    try {
      const id = catalogRequestId('catalog-category', businessId, userId, requestId);
      const created = await createCatalogRowOnce('BusinessCatalogCategory', id, { business_user_id: businessId, ...fields });
      if (!created.row) throw new Error('Category create returned no row');
      if (created.replay && created.row.name !== fields.name) {
        return res.status(409).json({ error: 'This request was already used for a different category.', code: 'CATALOG_REQUEST_REUSED' });
      }
      category = created.row;
    } catch (error) {
      logger.error('Error creating catalog category', { error: error.message });
      return res.status(500).json({ error: 'Failed to create category' });
    }

    res.status(201).json({ category });
  } catch (err) {
    logger.error('Create category error', { error: err.message });
    res.status(500).json({ error: 'Failed to create category' });
  }
});


router.get('/:businessId/catalog/categories', verifyToken, async (req, res) => {
  try {
    const { businessId } = req.params;
    const userId = req.user.id;

    const access = await checkBusinessPermission(businessId, userId, 'catalog.view');
    if (!access.hasAccess) {
      return res.status(403).json({ error: 'No access' });
    }

    const { data: categories, error } = await supabaseAdmin
      .from('BusinessCatalogCategory')
      .select('*')
      .eq('business_user_id', businessId)
      .eq('is_active', true)
      .order('sort_order');

    if (error) {
      logger.error('Error fetching categories', { error: error.message });
      return res.status(500).json({ error: 'Failed to fetch categories' });
    }

    res.json({ categories: categories || [] });
  } catch (err) {
    logger.error('Get categories error', { error: err.message });
    res.status(500).json({ error: 'Failed to fetch categories' });
  }
});


router.patch('/:businessId/catalog/categories/:catId', verifyToken, validate(updateCategorySchema), async (req, res) => {
  try {
    const { businessId, catId } = req.params;
    const userId = req.user.id;

    const access = await checkBusinessPermission(businessId, userId, 'catalog.manage');
    if (!access.hasAccess) {
      return res.status(403).json({ error: 'No permission to manage catalog' });
    }

    const { data: category, error } = await supabaseAdmin
      .from('BusinessCatalogCategory')
      .update({ ...req.body, updated_at: new Date().toISOString() })
      .eq('id', catId)
      .eq('business_user_id', businessId)
      .select()
      .maybeSingle();

    if (error) {
      logger.error('Error updating category', { error: error.message });
      return res.status(500).json({ error: 'Failed to update category' });
    }
    if (!category) return res.status(404).json({ error: CATEGORY_GONE });

    res.json({ category });
  } catch (err) {
    logger.error('Update category error', { error: err.message });
    res.status(500).json({ error: 'Failed to update category' });
  }
});


router.delete('/:businessId/catalog/categories/:catId', verifyToken, async (req, res) => {
  try {
    const { businessId, catId } = req.params;
    const userId = req.user.id;

    const access = await checkBusinessPermission(businessId, userId, 'catalog.manage');
    if (!access.hasAccess) {
      return res.status(403).json({ error: 'No permission to manage catalog' });
    }

    // The database clears item assignments in the same transaction. Retain
    // this category row so replaying its original create cannot resurrect it.
    const { error } = await supabaseAdmin
      .from('BusinessCatalogCategory')
      .update({ is_active: false, updated_at: new Date().toISOString() })
      .eq('id', catId)
      .eq('business_user_id', businessId);

    if (error) {
      logger.error('Error deleting category', { error: error.message });
      return res.status(500).json({ error: 'Failed to delete category' });
    }

    res.json({ message: 'Category deleted' });
  } catch (err) {
    logger.error('Delete category error', { error: err.message });
    res.status(500).json({ error: 'Failed to delete category' });
  }
});

// --- Items ---

router.post('/:businessId/catalog/items', verifyToken, validate(createCatalogItemRequestSchema), async (req, res) => {
  try {
    const { businessId } = req.params;
    const userId = req.user.id;

    const access = await checkBusinessPermission(businessId, userId, 'catalog.edit');
    if (!access.hasAccess) {
      return res.status(403).json({ error: 'No permission to edit catalog' });
    }

    // Donation items must use open-amount or suggested amounts — no fixed price
    if (req.body.kind === 'donation' && req.body.price_cents != null) {
      return res.status(400).json({
        error: 'Donation items cannot have a fixed price. Use suggested_amounts for preset options or leave blank for open-amount.',
        code: 'DONATION_NO_FIXED_PRICE',
      });
    }
    if (req.body.image_url && !isPublicStorageUrl(req.body.image_url)) {
      return res.status(400).json({ error: CATALOG_OUTSIDE_IMAGE_ERROR });
    }
    const pricesProblem = catalogItems.priceProblem(req.body);
    if (pricesProblem) return res.status(400).json({ error: pricesProblem, code: 'VALIDATION', field: 'price_max_cents' });
    const orderingProblem = storefrontPage.checkItem(req.body) || await soldAt.locationsProblem(businessId, req.body.available_at_location_ids);
    if (orderingProblem) return res.status(400).json(orderingProblem);

    const { client_request_id: requestId, option_counts: optionCounts, ...sent } = req.body;
    let fields = { ...sent, ...storefrontPage.itemWrites(sent) };
    // A count for each size, where the shop counts them one by one (services/businessCommerce/stockSplit.js).
    const split = stockSplit.forSave({}, fields, optionCounts);
    if (split?.refused) return refuseCounts(res, split.refused);
    // A batch is offered by its own route alone (services/businessCommerce/batch.js).
    if (sent.details) [{ details: fields.details }] = await itemBatch.keepOwn(businessId, [{ details: sent.details }]);
    // Counted now, where a number came with it.
    const counted = storefrontPage.countTime({}, split ? { ...fields, ...split.columns } : fields);
    if (counted) fields.details = { ...fields.details, ...counted };
    if (split) fields = stockSplit.applied(fields, split);
    // A new item goes last. The phones don't say where, and the column's own 0 put it among the first.
    if (fields.sort_order === undefined) fields.sort_order = await catalogItems.nextPlace(businessId);
    let created;
    try {
      const id = catalogRequestId('catalog-item', businessId, userId, requestId);
      created = await createCatalogRowOnce('BusinessCatalogItem', id, { business_user_id: businessId, ...fields });
      if (!created.row) throw new Error('Catalog item create returned no row');
    } catch (error) {
      if (error.code === '23514' && error.message === 'CATALOG_CATEGORY_UNAVAILABLE') {
        return res.status(400).json({ error: 'Choose an active category from this business.', code: 'CATALOG_CATEGORY_UNAVAILABLE' });
      }
      logger.error('Error creating catalog item', { error: error.message });
      return res.status(500).json({ error: 'Failed to create item' });
    }
    const item = created.row;
    if (created.replay) {
      // Fields the request left out took the table's defaults, so only the ones it sent are compared.
      const same = (key) => fields[key] === undefined || (item[key] ?? null) === (fields[key] ?? null);
      let sameCategory = same('category_id');
      // A removed category clears the item's group. A retry of the original
      // create still recovers that item, without restoring the deleted group.
      if (!sameCategory && item.category_id == null && fields.category_id) {
        const { data: removedCategory, error: categoryError } = await supabaseAdmin
          .from('BusinessCatalogCategory')
          .select('id')
          .eq('id', fields.category_id)
          .eq('business_user_id', businessId)
          .eq('is_active', false)
          .maybeSingle();
        if (categoryError) return res.status(503).json({ error: 'Could not check the original item. Please try again.' });
        sameCategory = Boolean(removedCategory);
      }
      if (item.name !== fields.name || !['kind', 'price_cents'].every(same) || !sameCategory) {
        return res.status(409).json({ error: 'This request was already used for a different item.', code: 'CATALOG_REQUEST_REUSED' });
      }
      return res.status(201).json({ item: storefrontPage.teamItem(item) });
    }

    await writeAuditLog(businessId, userId, 'create_catalog_item', 'BusinessCatalogItem', item.id, { name: fields.name });

    // Recalculate profile completeness after catalog mutation
    calculateAndStoreCompleteness(businessId).catch((err) => {
      logger.error('Post-catalog-create completeness calculation failed', { businessId, error: err.message });
    });

    res.status(201).json({ item: storefrontPage.teamItem(item) });
  } catch (err) {
    logger.error('Create catalog item error', { error: err.message });
    res.status(500).json({ error: 'Failed to create item' });
  }
});


router.get('/:businessId/catalog/items', verifyToken, async (req, res) => {
  try {
    const { businessId } = req.params;
    const userId = req.user.id;

    const access = await checkBusinessPermission(businessId, userId, 'catalog.view');
    if (!access.hasAccess) {
      return res.status(403).json({ error: 'No access' });
    }

    res.json(await catalogItems.listItems(businessId, req.query));
  } catch (err) {
    logger.error('Get catalog items error', { error: err.message });
    res.status(500).json({ error: 'Failed to fetch items' });
  }
});


router.get('/:businessId/catalog/items/:itemId', verifyToken, async (req, res) => {
  try {
    const { businessId, itemId } = req.params;
    const access = await checkBusinessPermission(businessId, req.user.id, 'catalog.view');
    if (!access.hasAccess) return res.status(403).json({ error: 'No access' });
    const item = Joi.string().uuid().validate(itemId).error ? null : await catalogItems.readItem(businessId, itemId);
    if (!item) return res.status(404).json({ error: ITEM_GONE });
    res.json({ item });
  } catch (err) {
    logger.error('Get catalog item error', { error: err.message });
    res.status(500).json({ error: 'Failed to fetch item' });
  }
});


router.patch('/:businessId/catalog/items/:itemId', verifyToken, validate(updateCatalogItemSchema), async (req, res) => {
  try {
    const { businessId, itemId } = req.params;
    const userId = req.user.id;

    const access = await checkBusinessPermission(businessId, userId, 'catalog.edit');
    if (!access.hasAccess) {
      return res.status(403).json({ error: 'No permission to edit catalog' });
    }

    // Donation items must use open-amount or suggested amounts — no fixed price
    if (req.body.kind === 'donation' && req.body.price_cents != null) {
      return res.status(400).json({
        error: 'Donation items cannot have a fixed price. Use suggested_amounts for preset options or leave blank for open-amount.',
        code: 'DONATION_NO_FIXED_PRICE',
      });
    }
    if (req.body.image_url && !isPublicStorageUrl(req.body.image_url)) {
      // An item may keep the photo it already has.
      const { data: current } = await supabaseAdmin
        .from('BusinessCatalogItem')
        .select('image_url')
        .eq('id', itemId)
        .eq('business_user_id', businessId)
        .maybeSingle();
      if (current?.image_url !== req.body.image_url) {
        return res.status(400).json({ error: CATALOG_OUTSIDE_IMAGE_ERROR });
      }
    }
    // Ordering for pickup (Wave D) is checked against the item as it will stand: its kind, price and stock count.
    if (storefrontPage.KEYS.some((key) => req.body[key] !== undefined) || ['kind', 'price_cents', 'price_max_cents'].some((key) => req.body[key] !== undefined)) {
      const { data: stored, error: storedError } = await supabaseAdmin
        .from('BusinessCatalogItem')
        .select('kind, price_cents, price_max_cents, is_orderable, track_inventory, stock_quantity, modifiers')
        .eq('id', itemId)
        .eq('business_user_id', businessId)
        .maybeSingle();
      if (storedError) return res.status(503).json({ error: 'Could not check the item. Please try again.' });
      if (!stored) return res.status(404).json({ error: ITEM_GONE });
      const pricesProblem = catalogItems.priceProblem(req.body, stored);
      if (pricesProblem) return res.status(400).json({ error: pricesProblem, code: 'VALIDATION', field: 'price_max_cents' });
      const orderingProblem = storefrontPage.checkItem(req.body, stored);
      if (orderingProblem) return res.status(400).json(orderingProblem);
    }
    const placesProblem = await soldAt.locationsProblem(businessId, req.body.available_at_location_ids);
    if (placesProblem) return res.status(400).json(placesProblem);

    // A size marked sold out while the form was open, or while it is saved, stays marked; a count that changed meanwhile isn't written over.
    const { data: item, error } = await itemSaves.saveForm(businessId, itemId, req.body);

    if (error) {
      if (error.code === '23514' && error.message === 'CATALOG_CATEGORY_UNAVAILABLE') {
        return res.status(400).json({ error: 'Choose an active category from this business.', code: 'CATALOG_CATEGORY_UNAVAILABLE' });
      }
      if (error.refusal) return refuseCounts(res, error.refusal);
      if (error.code === 'ITEM_BUSY') return res.status(409).json({ error: 'Somebody else is changing this item. Please try again.', code: 'ITEM_BUSY' });
      if (error.code === 'SOLD_AT_REGISTER') return res.status(400).json({ error: error.message, code: 'VALIDATION', field: 'available_at_location_ids' });
      if (error.code === 'COUNT_CHANGED') return res.status(409).json({ error: error.message, code: 'COUNT_CHANGED', details: { stock_quantity: error.stock_quantity } });
      logger.error('Error updating catalog item', { error: error.message });
      return res.status(500).json({ error: 'Failed to update item' });
    }
    if (!item) return res.status(404).json({ error: ITEM_GONE });
    // What customers book follows the service. A failure is an edit that didn't finish: saving again finishes it.
    await serviceBooking.syncServiceBooking(item);
    // The team's activity list has always had a line for this. Which fields were sent, never what they say.
    await writeAuditLog(businessId, userId, 'update_catalog_item', 'BusinessCatalogItem', itemId, { name: item.name, fields: Object.keys(req.body).filter((key) => key !== 'seen_quantity') });

    // Recalculate profile completeness after catalog mutation
    calculateAndStoreCompleteness(businessId).catch((err) => {
      logger.error('Post-catalog-update completeness calculation failed', { businessId, error: err.message });
    });

    res.json({ item: storefrontPage.teamItem(item) });
  } catch (err) {
    logger.error('Update catalog item error', { error: err.message });
    res.status(500).json({ error: 'Failed to update item' });
  }
});


router.delete('/:businessId/catalog/items/:itemId', verifyToken, async (req, res) => {
  try {
    const { businessId, itemId } = req.params;
    const userId = req.user.id;

    const access = await checkBusinessPermission(businessId, userId, 'catalog.manage');
    if (!access.hasAccess) {
      return res.status(403).json({ error: 'No permission to manage catalog' });
    }

    // Soft-delete (archive)
    const { data: archived, error } = await supabaseAdmin
      .from('BusinessCatalogItem')
      .update({ status: 'archived', updated_at: new Date().toISOString() })
      .eq('id', itemId)
      .eq('business_user_id', businessId)
      .select()
      .maybeSingle();

    if (error) {
      logger.error('Error deleting catalog item', { error: error.message });
      return res.status(500).json({ error: 'Failed to delete item' });
    }
    if (!archived) return res.status(404).json({ error: ITEM_GONE });
    await serviceBooking.syncServiceBooking(archived); // no longer bookable online

    await writeAuditLog(businessId, userId, 'delete_catalog_item', 'BusinessCatalogItem', itemId, { name: archived.name });
    calculateAndStoreCompleteness(businessId).catch((err) => {
      logger.error('Post-catalog-archive completeness calculation failed', { businessId, error: err.message });
    });
    res.json({ message: 'Item archived' });
  } catch (err) {
    logger.error('Delete catalog item error', { error: err.message });
    res.status(500).json({ error: 'Failed to delete item' });
  }
});


// --- A service booked online (Wave C): services/scheduling/serviceBooking.js ---

const serviceBookingSchema = Joi.object({
  on: Joi.boolean().required(),
  pay: Joi.string().valid('full', 'deposit', 'visit'),
  deposit_cents: Joi.number().integer().min(0),
  duration_min: Joi.number().integer().min(5).max(1440),
  requires_approval: Joi.boolean(),
  staff_user_ids: Joi.array().items(Joi.string().uuid()).max(50),
  location_id: Joi.string().uuid().allow(null),
  where: Joi.string().valid('business', 'customer'),
  cancel: Joi.string().valid('24h', '48h', 'always', 'custom'),
  // What it needs of the business's rooms and equipment (businessResources.js). Left out: as it is.
  needs: Joi.array().items(Joi.object({ id: Joi.string().uuid().lowercase().required(), count: Joi.number().integer().min(1).max(50).default(1) })).max(8),
});

/** Runs one of the two routes below for someone on the team with `permission`; sends every refusal they can make. */
async function withServiceBooking(req, res, permission, run) {
  try {
    if (!schedulingOn()) return res.status(403).json({ error: "Online booking isn't available yet.", code: 'SCHEDULING_UNAVAILABLE' });
    const { businessId, itemId } = req.params;
    if (Joi.string().uuid().validate(itemId).error) return res.status(404).json({ error: "That service isn't in this business's catalog.", code: 'ITEM_NOT_FOUND' });
    const acting = await businessActing.actingForBusiness({ businessUserId: businessId, actorUserId: req.user.id, permission });
    if (!acting.ok) return res.status(acting.status).json({ error: acting.error, code: acting.code });
    return res.json({ booking: await run({ businessId, itemId, actorUserId: req.user.id }) });
  } catch (err) {
    if (err.safe) return res.status(err.statusCode).json({ error: err.message, code: err.code, ...(err.way ? { way: err.way } : {}), ...(err.fix ? { fix: err.fix } : {}), ...(err.visits ? { visits: err.visits } : {}) });
    logger.error('Service booking error', { businessId: req.params.businessId, itemId: req.params.itemId, error: err.message });
    return res.status(503).json({ error: "That didn't go through. Please try again.", code: 'UNAVAILABLE' });
  }
}

/** GET /:businessId/catalog/items/:itemId/booking — how the service is booked online, or could be */
router.get('/:businessId/catalog/items/:itemId/booking', verifyToken, (req, res) => withServiceBooking(req, res, 'catalog.view',
  async ({ businessId, itemId, actorUserId }) => {
    const { hasAccess } = await checkBusinessPermission(businessId, actorUserId, 'catalog.edit', { throwOnError: true });
    return serviceBooking.readServiceBooking({ businessId, itemId, canChange: hasAccess });
  }));

/** POST /:businessId/catalog/items/:itemId/booking — switch it on or off, or change how it is booked */
router.post('/:businessId/catalog/items/:itemId/booking', verifyToken, validate(serviceBookingSchema), (req, res) => withServiceBooking(req, res, 'catalog.edit',
  async ({ businessId, itemId, actorUserId }) => {
    const { note } = await serviceBooking.setServiceBooking({ businessId, itemId, actorUserId, body: req.body });
    return { ...await serviceBooking.readServiceBooking({ businessId, itemId, canChange: true }), note };
  }));

const addOnList = () => Joi.array().max(addOns.MOST).required().items(Joi.object({
  id: Joi.string().max(64).allow(null), name: Joi.string().trim().min(1).max(60).required(), paused: Joi.boolean(),
  minutes: Joi.number().integer().min(0).max(addOns.MOST_MINUTES).required(), price_cents: Joi.number().integer().min(0).max(addOns.MOST_CENTS).required(),
}));
/**
 * POST /:businessId/catalog/items/:itemId/add-ons — what customers can add to the service (services/scheduling/addOns.js): `add_ons`, the whole
 * list as it is wanted, and `seen`, the one the sheet opened with.
 */
router.post('/:businessId/catalog/items/:itemId/add-ons', verifyToken, validate(Joi.object({ add_ons: addOnList(), seen: addOnList() })), (req, res) => withServiceBooking(req, res, 'catalog.edit',
  async ({ businessId, itemId, actorUserId }) => {
    await addOns.setAddOns({ businessId, itemId, actorUserId, list: req.body.add_ons, seen: req.body.seen });
    return serviceBooking.readServiceBooking({ businessId, itemId, canChange: true });
  }));

const wayKeys = () => Joi.array().items(Joi.string().valid(...serviceWays.WAYS)).unique().required();
/**
 * POST /:businessId/catalog/items/:itemId/ways — what else customers can do with the service (services/scheduling/serviceWays.js):
 * `ways`, all that are wanted, and `seen`, those the sheet opened with. Booking itself stays as it is.
 */
router.post('/:businessId/catalog/items/:itemId/ways', verifyToken, validate(Joi.object({ ways: wayKeys(), seen: wayKeys() })), (req, res) => withServiceBooking(req, res, 'catalog.edit',
  async ({ businessId, itemId, actorUserId }) => {
    await serviceWays.setServiceWays({ businessId, itemId, actorUserId, ways: req.body.ways, seen: req.body.seen });
    return serviceBooking.readServiceBooking({ businessId, itemId, canChange: true });
  }));


/**
 * POST /:businessId/catalog/items/reorder — Bulk update sort_order, all or none
 * Body: { items: [{ id, sort_order }] }
 */
router.post('/:businessId/catalog/items/reorder', verifyToken, validate(catalogItems.reorderSchema), async (req, res) => {
  try {
    const { businessId } = req.params;
    const userId = req.user.id;
    const access = await checkBusinessPermission(businessId, userId, 'catalog.edit');
    if (!access.hasAccess) {
      return res.status(403).json({ error: 'No permission to edit catalog' });
    }

    const count = await catalogItems.reorderItems(businessId, req.body.items);
    await writeAuditLog(businessId, userId, 'reorder_catalog', 'BusinessCatalogItem', null, { count });
    res.json({ message: 'Reorder saved', count });
  } catch (err) {
    logger.error('Reorder catalog items error', { error: err.message });
    res.status(500).json({ error: 'Failed to reorder items' });
  }
});

/**
 * POST /:businessId/catalog/items/bulk — one change to many items, all or none.
 * Body: { item_ids, and any of status, category_id (null: none), is_featured, price_percent (with price_round_cents),
 * available_at_location_ids (empty: every location) }.
 * Archiving needs catalog.manage, as archiving one does.
 */
router.post('/:businessId/catalog/items/bulk', verifyToken, validate(catalogItems.bulkSchema), async (req, res) => {
  try {
    const { businessId } = req.params;
    const userId = req.user.id;
    const access = await checkBusinessPermission(businessId, userId, req.body.status === 'archived' ? 'catalog.manage' : 'catalog.edit');
    if (!access.hasAccess) {
      return res.status(403).json({ error: 'No permission to edit catalog' });
    }

    const placesProblem = await soldAt.locationsProblem(businessId, req.body.available_at_location_ids)
      || await registerPlace.bulkProblem(businessId, req.body.item_ids, req.body.available_at_location_ids);
    if (placesProblem) return res.status(400).json(placesProblem);
    const result = await catalogItems.changeItems(businessId, req.body);
    const { item_ids: _ids, ...changes } = req.body;
    await writeAuditLog(businessId, userId, 'bulk_update_catalog', 'BusinessCatalogItem', null, { count: result.updated, changes });
    calculateAndStoreCompleteness(businessId).catch((err) => {
      logger.error('Post-catalog-bulk completeness calculation failed', { businessId, error: err.message });
    });
    res.json(result);
  } catch (err) {
    if (err.code === '23514' && err.message === 'CATALOG_CATEGORY_UNAVAILABLE') {
      return res.status(400).json({ error: 'Choose an active category from this business.', code: 'CATALOG_CATEGORY_UNAVAILABLE' });
    }
    logger.error('Bulk catalog change error', { error: err.message });
    res.status(500).json({ error: "That didn't go through. Nothing was changed. Please try again." });
  }
});


/**
 * POST /:businessId/catalog/:itemId/donate — Create a donation payment intent
 * Body: { amount_cents: number }. The donor is always the signed-in person; a donor_user_id that older clients send
 * is accepted and not used.
 */
const donateSchema = Joi.object({
  amount_cents: Joi.number().integer().min(100).required()
    .messages({ 'number.min': 'Minimum donation is $1.00' }),
  donor_user_id: Joi.string().uuid().optional(),
});

// Nobody can receive what these two routes would charge: a business account has no sign-in and so no wallet, and no
// screen starts a catalog payment. Until a checkout exists that pays the business's owner (as invoices do), they refuse
// instead of taking a card payment that can never be released.
const CATALOG_CHECKOUT_ENABLED = false;
const refuseCatalogCheckout = (res) => res.status(409).json({
  error: "Paying for catalog items isn't available yet.",
  code: 'CATALOG_CHECKOUT_UNAVAILABLE',
});

router.post('/:businessId/catalog/:itemId/donate', verifyToken, validate(donateSchema), async (req, res) => {
  try {
    if (!CATALOG_CHECKOUT_ENABLED) return refuseCatalogCheckout(res);
    const { businessId, itemId } = req.params;
    const userId = req.user.id;
    const { amount_cents } = req.body;

    // Fetch catalog item and confirm it's a donation kind
    const { data: item, error: itemErr } = await supabaseAdmin
      .from('BusinessCatalogItem')
      .select('id, kind, name, tax_deductible, suggested_amounts, business_user_id')
      .eq('id', itemId)
      .eq('business_user_id', businessId)
      .eq('status', 'active')
      .maybeSingle();

    if (itemErr || !item) {
      return res.status(404).json({ error: 'Catalog item not found', code: 'ITEM_NOT_FOUND' });
    }
    if (item.kind !== 'donation') {
      return res.status(400).json({ error: 'This item is not a donation. Use /purchase instead.', code: 'NOT_DONATION' });
    }

    // Get effective fee rate and calculate fees
    const feeRate = await stripeService.getEffectiveFeeRate(businessId);
    const fees = stripeService.calculateFees(amount_cents, feeRate);

    // Create payment intent
    const result = await stripeService.createPaymentIntentForGig({
      payerId: userId,
      payeeId: businessId,
      gigId: null,
      amount: amount_cents,
      metadata: {
        type: 'catalog_donation',
        catalog_item_id: itemId,
        catalog_item_name: item.name,
        tax_deductible: String(!!item.tax_deductible),
      },
    });

    if (!result.success) {
      return res.status(500).json({ error: 'Failed to create payment', code: 'PAYMENT_FAILED' });
    }

    res.status(201).json({
      client_secret: result.clientSecret,
      payment_intent_id: result.paymentIntentId,
      payment_id: result.paymentId,
      amount_cents,
      fee_cents: fees.platformFee,
      net_to_business: fees.amountToPayee,
      tax_deductible: !!item.tax_deductible,
      item_name: item.name,
    });
  } catch (err) {
    logger.error('Donate endpoint error', { error: err.message });
    res.status(500).json({ error: 'Failed to process donation', code: 'INTERNAL_ERROR' });
  }
});


/**
 * POST /:businessId/catalog/:itemId/purchase — Create a payment intent for a fixed-price catalog item
 * Body: { payment_method_id?: string }
 */
const purchaseSchema = Joi.object({
  payment_method_id: Joi.string().optional(),
});

router.post('/:businessId/catalog/:itemId/purchase', verifyToken, validate(purchaseSchema), async (req, res) => {
  try {
    if (!CATALOG_CHECKOUT_ENABLED) return refuseCatalogCheckout(res);
    const { businessId, itemId } = req.params;
    const userId = req.user.id;
    const { payment_method_id } = req.body;

    // Fetch catalog item
    const { data: item, error: itemErr } = await supabaseAdmin
      .from('BusinessCatalogItem')
      .select('id, kind, name, price_cents, tax_deductible, business_user_id')
      .eq('id', itemId)
      .eq('business_user_id', businessId)
      .eq('status', 'active')
      .maybeSingle();

    if (itemErr || !item) {
      return res.status(404).json({ error: 'Catalog item not found', code: 'ITEM_NOT_FOUND' });
    }
    if (item.kind === 'donation') {
      return res.status(400).json({ error: 'Donation items must use the /donate endpoint.', code: 'USE_DONATE_ENDPOINT' });
    }
    if (item.price_cents == null || item.price_cents <= 0) {
      return res.status(400).json({ error: 'Item has no fixed price set.', code: 'NO_PRICE' });
    }

    const feeRate = await stripeService.getEffectiveFeeRate(businessId);
    const fees = stripeService.calculateFees(item.price_cents, feeRate);

    const result = await stripeService.createPaymentIntentForGig({
      payerId: userId,
      payeeId: businessId,
      gigId: null,
      amount: item.price_cents,
      paymentMethodId: payment_method_id || undefined,
      metadata: {
        type: 'catalog_purchase',
        catalog_item_id: itemId,
        catalog_item_name: item.name,
      },
    });

    if (!result.success) {
      return res.status(500).json({ error: 'Failed to create payment', code: 'PAYMENT_FAILED' });
    }

    res.status(201).json({
      client_secret: result.clientSecret,
      payment_intent_id: result.paymentIntentId,
      payment_id: result.paymentId,
      amount_cents: item.price_cents,
      fee_cents: fees.platformFee,
      net_to_business: fees.amountToPayee,
      item_name: item.name,
    });
  } catch (err) {
    logger.error('Purchase endpoint error', { error: err.message });
    res.status(500).json({ error: 'Failed to process purchase', code: 'INTERNAL_ERROR' });
  }
});


/**
 * POST /:businessId/catalog/:itemId/request — Ask the business for a catalog item: the customer's message in their chat
 */
router.post('/:businessId/catalog/:itemId/request', verifyToken, catalogRequestLimiter, async (req, res) => {
  try {
    const { businessId, itemId } = req.params;
    const actorUserId = req.user.id;

    // Fetch catalog item
    const { data: item, error: itemErr } = await supabaseAdmin
      .from('BusinessCatalogItem')
      .select('id, name, description, kind, price_cents, price_unit, status')
      .eq('id', itemId)
      .eq('business_user_id', businessId)
      .eq('status', 'active')
      .single();

    if (itemErr || !item) {
      return res.status(404).json({ error: 'Catalog item not found' });
    }

    if (!require('../services/quotes/askForQuote').askable(item)) {
      return res.status(400).json({ error: 'Only services, classes, rentals and events can be requested' });
    }

    // The same gates as POST /:businessId/inbox/start: this writes in that conversation.
    if (req.user.accountType === 'curator') return res.status(403).json({ error: 'This account cannot send messages' });
    if (await isUnpublishedBusiness(businessId)) return res.status(404).json({ error: 'Catalog item not found' });
    if (await require('../services/blockService').isBlocked(actorUserId, businessId)) {
      return res.status(403).json({ error: "You can't message this person." });
    }
    // The business's own team doesn't request its services: its page offers them no button (can_ask_quote), and the
    // request would be a message, with a push, to their own inbox.
    let insider;
    try {
      insider = await require('../services/businessMoney/shared').isBusinessInsider(businessId, actorUserId);
    } catch (_) {
      return res.status(503).json({ error: "We couldn't send your request right now. Please try again.", code: 'INSIDER_CHECK_UNAVAILABLE' });
    }
    if (insider) return res.status(403).json({ error: "You can't request a service from your own business.", code: 'OWN_BUSINESS' });

    // Get business name
    const { data: bizUser } = await supabaseAdmin
      .from('User')
      .select('name')
      .eq('id', businessId)
      .single();

    // Get avg response time
    const { data: profile } = await supabaseAdmin
      .from('BusinessProfile')
      .select('avg_response_minutes')
      .eq('business_user_id', businessId)
      .single();

    // The request is a message in the two's conversation (Wave C): the business answers there, with a quote.
    const { roomId, messageId } = await askForQuote.sayRequest({
      businessId, customerId: actorUserId, item, note: typeof req.body?.note === 'string' ? req.body.note : null,
      io: req.app.get('io'), requestId: req.requestId,
    });

    await writeAuditLog(businessId, actorUserId, 'catalog_booking_request', 'BusinessCatalogItem', itemId, {
      item_id: itemId,
      item_name: item.name,
    });

    res.status(201).json({
      booking_id: messageId,
      room_id: roomId,
      item_name: item.name,
      business_name: bizUser?.name || 'Business',
      avg_response_minutes: profile?.avg_response_minutes || null,
    });
  } catch (err) {
    if (err.code === 'BLOCK_CHECK_UNAVAILABLE') return res.status(503).json({ error: err.message, code: err.code });
    if (err.blocked) return res.status(403).json({ error: "You can't message this person." });
    logger.error('Catalog booking request error', { error: err.message });
    res.status(500).json({ error: 'Failed to create booking request' });
  }
});

/**
 * GET /:businessId/bookings — a business's bookings, newest first, for any active member of its team (as the bookings
 * list at /api/scheduling/bookings). A booking with several hosts is one booking here. One still waiting for its customer
 * to pay, or kept while a quote's deposit is taken, isn't the business's yet and isn't listed.
 * Query: ?status=pending|accepted|declined|cancelled|completed (optional; accepted is a confirmed booking)
 *        ?limit (default 50, max 100)
 */
router.get('/:businessId/bookings', verifyToken, async (req, res) => {
  try {
    const { businessId } = req.params;
    const userId = req.user.id;

    const access = await checkBusinessPermission(businessId, userId);
    if (!access.hasAccess) {
      return res.status(403).json({ error: 'You do not have access to this business' });
    }

    const limit = Math.min(Math.max(parseInt(req.query.limit, 10) || 50, 1), 100);
    const STATUSES = { pending: 'pending', accepted: 'confirmed', declined: 'declined', cancelled: 'cancelled', completed: 'completed' };
    const status = Object.hasOwn(STATUSES, req.query.status) ? STATUSES[req.query.status] : null;

    // Read on until there are enough: the ones left out don't count towards the limit.
    const BATCH = 100;
    const listed = new Map();
    for (let from = 0; listed.size < limit; from += BATCH) {
      let query = supabaseAdmin
        .from('Booking')
        .select('id, owner_type, invitee_user_id, invitee_name, start_at, end_at, status, created_at, payment_id, package_credit_id, '
          + 'cohost_of_booking_id, policy_snapshot, event_type:event_type_id(name, catalog_item_id, price_cents)')
        .eq('owner_type', 'business')
        .eq('owner_id', businessId)
        .is('cohost_of_booking_id', null)
        .order('created_at', { ascending: false })
        .order('id')
        .range(from, from + BATCH - 1);
      if (status) query = query.eq('status', status);

      const { data: bookings, error } = await query;
      if (error) {
        logger.error('Error fetching business bookings', { error: error.message, businessId });
        return res.status(500).json({ error: 'Failed to fetch bookings' });
      }
      const waiting = await require('../services/scheduling/bookingMoney').waitingToBePaid(bookings);
      for (const b of bookings || []) if (!waiting.has(b.id)) listed.set(b.id, b);
      if ((bookings || []).length < BATCH) break;
    }

    res.json({
      bookings: [...listed.values()].slice(0, limit).map((b) => ({
        id: b.id,
        requester_id: b.invitee_user_id,
        requester_name: b.invitee_name,
        catalog_item_id: b.event_type?.catalog_item_id || null,
        item_name: addOns.withNames(b.event_type?.name, addOns.chosenOf(b)) || null,
        // The service's public price, with what was added at its own. Never what this booking came to: the whole team reads this list.
        price_cents: b.event_type?.price_cents == null ? null : addOns.chosenOf(b).reduce((sum, one) => sum + one.price_cents, b.event_type.price_cents),
        status: b.status === 'confirmed' ? 'accepted' : b.status,
        start_at: b.start_at,
        end_at: b.end_at,
        created_at: b.created_at,
      })),
    });
  } catch (err) {
    logger.error('Business bookings error', { error: err.message });
    res.status(500).json({ error: 'Failed to fetch bookings' });
  }
});


// ================================================================
//  PAGES & BLOCKS
// ================================================================

router.post('/:businessId/pages', verifyToken, validate(createPageSchema), async (req, res) => {
  try {
    const { businessId } = req.params;
    const userId = req.user.id;

    const access = await checkBusinessPermission(businessId, userId, 'pages.manage');
    if (!access.hasAccess) {
      return res.status(403).json({ error: 'No permission to manage pages' });
    }

    // Check slug uniqueness for this business
    const { data: existing } = await supabaseAdmin
      .from('BusinessPage')
      .select('id')
      .eq('business_user_id', businessId)
      .eq('slug', req.body.slug)
      .maybeSingle();

    if (existing) {
      return res.status(409).json({ error: 'Page slug already exists for this business' });
    }

    // If marking as default, unset existing default
    if (req.body.is_default) {
      await supabaseAdmin
        .from('BusinessPage')
        .update({ is_default: false })
        .eq('business_user_id', businessId)
        .eq('is_default', true);
    }

    const { data: page, error } = await supabaseAdmin
      .from('BusinessPage')
      .insert({
        business_user_id: businessId,
        ...req.body,
        draft_revision: 1,
        published_revision: 0,
      })
      .select()
      .single();

    if (error) {
      logger.error('Error creating page', { error: error.message });
      return res.status(500).json({ error: 'Failed to create page' });
    }

    await writeAuditLog(businessId, userId, 'create_page', 'BusinessPage', page.id, { slug: req.body.slug });
    res.status(201).json({ page });
  } catch (err) {
    logger.error('Create page error', { error: err.message });
    res.status(500).json({ error: 'Failed to create page' });
  }
});


router.get('/:businessId/pages', verifyToken, async (req, res) => {
  try {
    const { businessId } = req.params;
    const userId = req.user.id;

    const access = await checkBusinessPermission(businessId, userId, 'pages.view');
    if (!access.hasAccess) {
      return res.status(403).json({ error: 'No access' });
    }

    const { data: pages, error } = await supabaseAdmin
      .from('BusinessPage')
      .select('*')
      .eq('business_user_id', businessId)
      .order('nav_order');

    if (error) {
      logger.error('Error fetching pages', { error: error.message });
      return res.status(500).json({ error: 'Failed to fetch pages' });
    }

    res.json({ pages: pages || [] });
  } catch (err) {
    logger.error('Get pages error', { error: err.message });
    res.status(500).json({ error: 'Failed to fetch pages' });
  }
});


router.patch('/:businessId/pages/:pageId', verifyToken, validate(updatePageSchema), async (req, res) => {
  try {
    const { businessId, pageId } = req.params;
    const userId = req.user.id;

    const access = await checkBusinessPermission(businessId, userId, 'pages.edit');
    if (!access.hasAccess) {
      return res.status(403).json({ error: 'No permission to edit pages' });
    }

    // If changing slug, check uniqueness
    if (req.body.slug) {
      const { data: existing } = await supabaseAdmin
        .from('BusinessPage')
        .select('id')
        .eq('business_user_id', businessId)
        .eq('slug', req.body.slug)
        .neq('id', pageId)
        .maybeSingle();

      if (existing) {
        return res.status(409).json({ error: 'Page slug already in use' });
      }
    }

    // Handle default flag
    if (req.body.is_default) {
      await supabaseAdmin
        .from('BusinessPage')
        .update({ is_default: false })
        .eq('business_user_id', businessId)
        .eq('is_default', true);
    }

    const { data: page, error } = await supabaseAdmin
      .from('BusinessPage')
      .update({ ...req.body, updated_at: new Date().toISOString() })
      .eq('id', pageId)
      .eq('business_user_id', businessId)
      .select()
      .single();

    if (error) {
      logger.error('Error updating page', { error: error.message });
      return res.status(500).json({ error: 'Failed to update page' });
    }

    res.json({ page });
  } catch (err) {
    logger.error('Update page error', { error: err.message });
    res.status(500).json({ error: 'Failed to update page' });
  }
});


router.delete('/:businessId/pages/:pageId', verifyToken, async (req, res) => {
  try {
    const { businessId, pageId } = req.params;
    const userId = req.user.id;

    const access = await checkBusinessPermission(businessId, userId, 'pages.manage');
    if (!access.hasAccess) {
      return res.status(403).json({ error: 'No permission to manage pages' });
    }

    // Only this business's page, and never its default page
    const { data: page, error: pageErr } = await supabaseAdmin
      .from('BusinessPage')
      .select('is_default')
      .eq('id', pageId)
      .eq('business_user_id', businessId)
      .maybeSingle();

    if (pageErr) {
      logger.error('Error reading page to delete', { error: pageErr.message });
      return res.status(500).json({ error: 'Failed to delete page' });
    }
    if (!page) {
      return res.status(404).json({ error: 'Page not found' });
    }
    if (page.is_default) {
      return res.status(400).json({ error: 'Cannot delete the default page' });
    }

    // Delete blocks first, then page
    await supabaseAdmin
      .from('BusinessPageBlock')
      .delete()
      .eq('page_id', pageId);

    await supabaseAdmin
      .from('BusinessPageRevision')
      .delete()
      .eq('page_id', pageId);

    const { error } = await supabaseAdmin
      .from('BusinessPage')
      .delete()
      .eq('id', pageId)
      .eq('business_user_id', businessId);

    if (error) {
      logger.error('Error deleting page', { error: error.message });
      return res.status(500).json({ error: 'Failed to delete page' });
    }

    await writeAuditLog(businessId, userId, 'delete_page', 'BusinessPage', pageId, {});
    res.json({ message: 'Page deleted' });
  } catch (err) {
    logger.error('Delete page error', { error: err.message });
    res.status(500).json({ error: 'Failed to delete page' });
  }
});


/**
 * GET /:businessId/pages/:pageId/blocks — Get blocks
 * ?revision=draft (default) or ?revision=published
 */
router.get('/:businessId/pages/:pageId/blocks', verifyToken, async (req, res) => {
  try {
    const { businessId, pageId } = req.params;
    const userId = req.user.id;
    const revisionMode = req.query.revision || 'draft';

    const access = await checkBusinessPermission(businessId, userId, 'pages.view');
    if (!access.hasAccess) {
      return res.status(403).json({ error: 'No access' });
    }

    // Get page to find revision number
    const { data: page } = await supabaseAdmin
      .from('BusinessPage')
      .select('draft_revision, published_revision')
      .eq('id', pageId)
      .eq('business_user_id', businessId)
      .single();

    if (!page) {
      return res.status(404).json({ error: 'Page not found' });
    }

    const revisionNum = revisionMode === 'published' ? page.published_revision : page.draft_revision;

    if (revisionNum === 0 && revisionMode === 'published') {
      return res.json({ blocks: [], revision: 0, status: 'never_published' });
    }

    const { data: blocks, error } = await supabaseAdmin
      .from('BusinessPageBlock')
      .select('*')
      .eq('page_id', pageId)
      .eq('revision', revisionNum)
      .order('sort_order');

    if (error) {
      logger.error('Error fetching blocks', { error: error.message });
      return res.status(500).json({ error: 'Failed to fetch blocks' });
    }

    res.json({
      blocks: blocks || [],
      revision: revisionNum,
      draft_revision: page.draft_revision,
      published_revision: page.published_revision,
    });
  } catch (err) {
    logger.error('Get blocks error', { error: err.message });
    res.status(500).json({ error: 'Failed to fetch blocks' });
  }
});


/**
 * PUT /:businessId/pages/:pageId/blocks — Save draft blocks
 *
 * Replaces all blocks at the current draft_revision.
 * Bumps draft_revision if blocks already exist for current revision.
 */
router.put('/:businessId/pages/:pageId/blocks', verifyToken, validate(saveDraftBlocksSchema), async (req, res) => {
  try {
    const { businessId, pageId } = req.params;
    const userId = req.user.id;

    const access = await checkBusinessPermission(businessId, userId, 'pages.edit');
    if (!access.hasAccess) {
      return res.status(403).json({ error: 'No permission to edit pages' });
    }

    // Get page
    const { data: page } = await supabaseAdmin
      .from('BusinessPage')
      .select('draft_revision, published_revision')
      .eq('id', pageId)
      .eq('business_user_id', businessId)
      .single();

    if (!page) {
      return res.status(404).json({ error: 'Page not found' });
    }

    let draftRevision = page.draft_revision;

    // If draft_revision == published_revision, bump to avoid overwriting published blocks
    if (draftRevision === page.published_revision && page.published_revision > 0) {
      draftRevision = page.published_revision + 1;
      await supabaseAdmin
        .from('BusinessPage')
        .update({ draft_revision: draftRevision, updated_at: new Date().toISOString() })
        .eq('id', pageId);
    }

    // Delete existing draft blocks at this revision
    await supabaseAdmin
      .from('BusinessPageBlock')
      .delete()
      .eq('page_id', pageId)
      .eq('revision', draftRevision);

    // Insert new blocks
    const blockRows = req.body.blocks.map((b, idx) => ({
      page_id: pageId,
      revision: draftRevision,
      block_type: b.block_type,
      schema_version: b.schema_version || 1,
      sort_order: b.sort_order ?? idx,
      data: b.data,
      settings: b.settings || {},
      location_id: b.location_id || null,
      show_from: b.show_from || null,
      show_until: b.show_until || null,
      is_visible: b.is_visible !== false,
    }));

    const { data: blocks, error } = await supabaseAdmin
      .from('BusinessPageBlock')
      .insert(blockRows)
      .select();

    if (error) {
      logger.error('Error saving draft blocks', { error: error.message });
      return res.status(500).json({ error: 'Failed to save blocks' });
    }

    // Update page updated_at
    await supabaseAdmin
      .from('BusinessPage')
      .update({ draft_revision: draftRevision, updated_at: new Date().toISOString() })
      .eq('id', pageId);

    res.json({
      blocks: blocks || [],
      draft_revision: draftRevision,
    });
  } catch (err) {
    logger.error('Save draft blocks error', { error: err.message });
    res.status(500).json({ error: 'Failed to save blocks' });
  }
});


/**
 * POST /:businessId/pages/:pageId/publish — Publish draft
 *
 * Copies current draft blocks into a revision snapshot and sets published_revision.
 */
router.post('/:businessId/pages/:pageId/publish', verifyToken, async (req, res) => {
  try {
    const { businessId, pageId } = req.params;
    const userId = req.user.id;

    const access = await checkBusinessPermission(businessId, userId, 'pages.publish');
    if (!access.hasAccess) {
      return res.status(403).json({ error: 'No permission to publish pages' });
    }

    // Get page
    const { data: page } = await supabaseAdmin
      .from('BusinessPage')
      .select('draft_revision, published_revision')
      .eq('id', pageId)
      .eq('business_user_id', businessId)
      .single();

    if (!page) {
      return res.status(404).json({ error: 'Page not found' });
    }

    if (page.draft_revision === page.published_revision) {
      return res.status(400).json({ error: 'No new draft to publish' });
    }

    // Get draft blocks
    const { data: draftBlocks } = await supabaseAdmin
      .from('BusinessPageBlock')
      .select('*')
      .eq('page_id', pageId)
      .eq('revision', page.draft_revision)
      .order('sort_order');

    if (!draftBlocks || draftBlocks.length === 0) {
      return res.status(400).json({ error: 'Draft has no blocks' });
    }

    // Create revision snapshot
    const { error: revErr } = await supabaseAdmin
      .from('BusinessPageRevision')
      .insert({
        page_id: pageId,
        revision: page.draft_revision,
        blocks_snapshot: draftBlocks,
        published_by: userId,
        notes: req.body?.notes || null,
      });

    if (revErr) {
      logger.error('Error creating revision snapshot', { error: revErr.message });
      return res.status(500).json({ error: 'Failed to publish' });
    }

    // Update page
    const { error: pageErr } = await supabaseAdmin
      .from('BusinessPage')
      .update({
        published_revision: page.draft_revision,
        published_at: new Date().toISOString(),
        published_by: userId,
        updated_at: new Date().toISOString(),
      })
      .eq('id', pageId);

    if (pageErr) {
      logger.error('Error publishing page', { error: pageErr.message });
      return res.status(500).json({ error: 'Failed to publish' });
    }

    await writeAuditLog(businessId, userId, 'publish_page', 'BusinessPage', pageId, {
      revision: page.draft_revision,
    });

    res.json({
      message: 'Page published',
      published_revision: page.draft_revision,
    });
  } catch (err) {
    logger.error('Publish page error', { error: err.message });
    res.status(500).json({ error: 'Failed to publish' });
  }
});


/**
 * GET /:businessId/pages/:pageId/revisions — List revision history
 */
router.get('/:businessId/pages/:pageId/revisions', verifyToken, async (req, res) => {
  try {
    const { businessId, pageId } = req.params;
    const userId = req.user.id;

    const access = await checkBusinessPermission(businessId, userId, 'pages.view');
    if (!access.hasAccess) {
      return res.status(403).json({ error: 'No access' });
    }

    // Only this business's page: the page and its revisions are read side by side, and nothing is answered
    // unless the page is the business's.
    const [{ data: page, error: pageErr }, { data: revisions, error }] = await Promise.all([
      supabaseAdmin
        .from('BusinessPage')
        .select('id')
        .eq('id', pageId)
        .eq('business_user_id', businessId)
        .maybeSingle(),
      supabaseAdmin
        .from('BusinessPageRevision')
        .select(`
          id, page_id, revision, published_at, notes,
          publisher:published_by (id, username, name, profile_picture_url)
        `)
        .eq('page_id', pageId)
        .order('revision', { ascending: false }),
    ]);

    if (pageErr || error) {
      logger.error('Error fetching revisions', { error: (pageErr || error).message });
      return res.status(500).json({ error: 'Failed to fetch revisions' });
    }
    if (!page) {
      return res.status(404).json({ error: 'Page not found' });
    }

    // The teammate who published goes by their Local Profile, as the team list names them.
    const people = await loadChatPeople((revisions || []).map((rev) => rev.publisher?.id));
    res.json({ revisions: (revisions || []).map((rev) => ({ ...rev, publisher: chatPersonRow(rev.publisher, people) })) });
  } catch (err) {
    logger.error('Get revisions error', { error: err.message });
    res.status(500).json({ error: 'Failed to fetch revisions' });
  }
});


/**
 * POST /:businessId/pages/:pageId/revisions/:rev/restore
 * Restore a previous revision's blocks to the current draft.
 */
router.post('/:businessId/pages/:pageId/revisions/:rev/restore', verifyToken, async (req, res) => {
  try {
    const { businessId, pageId, rev } = req.params;
    const userId = req.user.id;
    const revisionNum = parseInt(rev, 10);

    const access = await checkBusinessPermission(businessId, userId, 'pages.edit');
    if (!access.hasAccess) {
      return res.status(403).json({ error: 'No permission to edit pages' });
    }

    // The current page state (only this business's page) and the revision snapshot, read side by side; the page
    // is checked first, so another business's revision is never used.
    const [{ data: page }, { data: revision, error: revErr }] = await Promise.all([
      supabaseAdmin
        .from('BusinessPage')
        .select('draft_revision, published_revision')
        .eq('id', pageId)
        .eq('business_user_id', businessId)
        .single(),
      supabaseAdmin
        .from('BusinessPageRevision')
        .select('blocks_snapshot')
        .eq('page_id', pageId)
        .eq('revision', revisionNum)
        .single(),
    ]);

    if (!page) {
      return res.status(404).json({ error: 'Page not found' });
    }
    if (revErr || !revision) {
      return res.status(404).json({ error: 'Revision not found' });
    }

    // Bump draft revision to avoid overwriting published blocks
    let newDraftRevision = page.draft_revision + 1;

    // Delete any existing blocks at the new draft revision
    await supabaseAdmin
      .from('BusinessPageBlock')
      .delete()
      .eq('page_id', pageId)
      .eq('revision', newDraftRevision);

    // Insert restored blocks from the snapshot
    const snapshot = revision.blocks_snapshot || [];
    if (snapshot.length > 0) {
      const blockRows = snapshot.map((b, idx) => ({
        page_id: pageId,
        revision: newDraftRevision,
        block_type: b.block_type,
        schema_version: b.schema_version || 1,
        sort_order: b.sort_order ?? idx,
        data: b.data,
        settings: b.settings || {},
        location_id: b.location_id || null,
        show_from: b.show_from || null,
        show_until: b.show_until || null,
        is_visible: b.is_visible !== false,
      }));

      const { error: insertErr } = await supabaseAdmin
        .from('BusinessPageBlock')
        .insert(blockRows);

      if (insertErr) {
        logger.error('Error restoring blocks', { error: insertErr.message });
        return res.status(500).json({ error: 'Failed to restore blocks' });
      }
    }

    // Update page draft_revision
    await supabaseAdmin
      .from('BusinessPage')
      .update({ draft_revision: newDraftRevision, updated_at: new Date().toISOString() })
      .eq('id', pageId);

    await writeAuditLog(businessId, userId, 'restore_revision', 'BusinessPage', pageId, {
      restored_revision: revisionNum,
      new_draft_revision: newDraftRevision,
    });

    res.json({
      message: 'Revision restored to draft',
      restored_revision: revisionNum,
      draft_revision: newDraftRevision,
    });
  } catch (err) {
    logger.error('Restore revision error', { error: err.message });
    res.status(500).json({ error: 'Failed to restore revision' });
  }
});


// ================================================================
//  PUBLIC BUSINESS PROFILE (no auth required)
// ================================================================

/**
 * One page view from an app's open (never who viewed: F-INV-2), unless the reader is on the business's team or opened
 * the same page from the same place a little while ago (one visit; `readerKey` is held in memory only).
 */
async function logPublicView(businessId, viewerId, source, readerKey) {
  try {
    if (require('../services/businessInsights/funnel').sameVisit(readerKey, businessId, source)) return;
    if (viewerId && await require('../services/businessMoney/shared').isBusinessInsider(businessId, viewerId)) return;
    const { error } = await supabaseAdmin.from('BusinessProfileView').insert({ business_user_id: businessId, viewer_user_id: null, source });
    if (error) throw error;
  } catch (err) {
    logger.warn('Business page view not logged', { businessId, error: err.message });
  }
}

/**
 * GET /public/:username — Public business profile
 */
router.get('/public/:username', optionalAuth, async (req, res) => {
  try {
    const { username } = req.params;

    // Get user
    const { data: bizUser, error: userErr } = await supabaseAdmin
      .from('User')
      .select('id, username, name, email, show_email, profile_picture_url, cover_photo_url, bio, tagline, average_rating, review_count, account_type')
      .eq('username', username)
      .eq('account_type', 'business')
      .maybeSingle();

    // A read that failed isn't "no such business": the apps offer to try again.
    if (userErr) return res.status(503).json({ error: BUSINESS_UNREAD });
    if (!bizUser) {
      return res.status(404).json({ error: 'Business not found' });
    }
    // The account email is public only when the business says so; public_email is the contact address.
    if (!bizUser.show_email || isInternalBusinessEmail(bizUser.email)) delete bizUser.email;
    delete bizUser.show_email;

    // Get published profile
    const { data: profile, error: profileErr } = await supabaseAdmin
      .from('BusinessProfile')
      .select('business_type, categories, description, logo_file_id, banner_file_id, public_email, public_phone, website, social_links, founded_year, employee_count, service_area, theme, attributes, founding_badge, active_from, active_until')
      .eq('business_user_id', bizUser.id)
      .eq('is_published', true)
      .maybeSingle();

    if (profileErr) return res.status(503).json({ error: BUSINESS_UNREAD });
    if (!profile) {
      return res.status(404).json({ error: 'Business profile not published' });
    }
    // The server's own attributes (proofs, the owner's business-file answers) are never public.
    if (profile.attributes) profile.attributes = withoutServerKeys(profile.attributes);
    profile.service_area = publicServiceArea(profile.service_area);
    // An app opening the page says where from (?source=, allowlisted): that open is a page view (Wave F). Without a
    // source nothing is counted, as before; the business's own team never is.
    if (insightSources.VIEW_SOURCES.includes(String(req.query.source || ''))) {
      void logPublicView(bizUser.id, req.user?.id || null, req.query.source, readerKeyOf(req));
    }

    // Get active locations, as anyone outside the business may see them
    const { data: locationRows } = await supabaseAdmin
      .from('BusinessLocation')
      .select(PUBLIC_LOCATION_COLUMNS)
      .eq('business_user_id', bizUser.id)
      .eq('is_active', true)
      .order('sort_order');
    // Their weekly hours, the holidays of the next 30 days, and whether each is open now.
    const { locations, hours: allHours, special_hours: specialHours } = await publicHours((locationRows || []).map(toPublicBusinessLocation));

    // Get published pages
    const { data: pages } = await supabaseAdmin
      .from('BusinessPage')
      .select('id, slug, title, description, is_default, show_in_nav, icon_key, nav_order, published_revision')
      .eq('business_user_id', bizUser.id)
      .gt('published_revision', 0)
      .order('nav_order');

    // Get published blocks for default page
    const defaultPage = (pages || []).find(p => p.is_default) || (pages || [])[0];
    let defaultBlocks = [];
    if (defaultPage && defaultPage.published_revision > 0) {
      const { data: blocks } = await supabaseAdmin
        .from('BusinessPageBlock')
        .select('id, block_type, schema_version, sort_order, data, settings, location_id, show_from, show_until, is_visible')
        .eq('page_id', defaultPage.id)
        .eq('revision', defaultPage.published_revision)
        .eq('is_visible', true)
        .order('sort_order');
      defaultBlocks = blocks || [];

      // Filter by schedule
      const now = new Date();
      defaultBlocks = defaultBlocks.filter(b => {
        if (b.show_from && new Date(b.show_from) > now) return false;
        if (b.show_until && new Date(b.show_until) <= now) return false;
        return true;
      });
    }

    // The featured catalog items, with storefront ordering (Wave D): each item's ordering fields and the page's
    // `commerce` object, read in one go. Never throws.
    const storefront = await storefrontPage.forPage({ businessUserId: bizUser.id, columns: PUBLIC_PAGE_ITEM_COLUMNS, featuredFirst: true, locations });
    // "Ask for a quote" (never throws); checked while the rest of the page is read.
    const asking = askForQuote.canAskQuote({ businessId: bizUser.id, businessType: profile.business_type, items: storefront.items, viewerId: req.user?.id });

    // Which of them can be booked online (never throws); read while the rest of the page is.
    const catalog = serviceBooking.attachBooking(storefront.items, { businessId: bizUser.id, viewerId: req.user?.id });

    // Get founding slot number if this is a founding business
    let foundingSlot = null;
    if (profile.founding_badge) {
      const { data: slot } = await supabaseAdmin
        .from('FoundingBusinessSlot')
        .select('slot_number, claimed_at')
        .eq('business_user_id', bizUser.id)
        .eq('status', 'active')
        .maybeSingle();
      foundingSlot = slot;
    }

    // No home field (county, verification tier) goes on this public page. A sole-proprietor residency badge, if
    // one is built, should be a server-computed boolean only (Stream 1, 2026-09-30).

    // Licence, bond and insurance lines from records a proof linked (business_claim on for this viewer); its booking
    // page and live Business Moments (business-discovery-map CONTRACT §11).
    const [trust, canAsk, booking, live] = await Promise.all([
      trustFor(bizUser.id, req.user || null), asking, ...businessCardExtras(bizUser.id, req.user?.id)]);
    // The business's punch card, and whether this viewer can buy its gift cards (Phase C1; never throws).
    const extras = await pageExtras({ businessUserId: bizUser.id, viewer: req.user || null, commerce: storefront.commerce || null });
    // What else a customer can do with a service, where its business chose more than booking (never throws).
    const services = await serviceBooking.attachWays(askForQuote.withAskQuote(await catalog, canAsk), {
      businessId: bizUser.id, viewerId: req.user?.id, chosen: storefront.ways, page: { profile, locations: locations || [], hours: allHours, canAsk },
    });

    res.json({
      business: bizUser,
      profile,
      locations: locations || [],
      hours: allHours,
      special_hours: specialHours,
      pages: pages || [],
      defaultPage: defaultPage ? {
        ...defaultPage,
        blocks: defaultBlocks,
      } : null,
      catalog: services,
      catalog_total: storefront.total,
      ...(storefront.commerce ? { commerce: storefront.commerce } : {}),
      ...extras,
      can_ask_quote: canAsk,
      booking,
      active_moments: live,
      founding_slot: foundingSlot,
      ...(trust || {}),
    });
  } catch (err) {
    logger.error('Public business profile error', { error: err.message, username: req.params.username });
    res.status(500).json({ error: 'Failed to fetch business profile' });
  }
});


// ============ BUSINESS REVIEWS ============

/**
 * GET /:businessId/reviews
 * Get all reviews where reviewee_id = businessId. Requires reviews.view permission.
 */
router.get('/:businessId/reviews', verifyToken, async (req, res) => {
  try {
    const { businessId } = req.params;
    const userId = req.user.id;

    // Permission check
    const access = await checkBusinessPermission(businessId, userId, 'reviews.view');
    if (!access.hasAccess) {
      return res.status(403).json({ error: 'You do not have permission to view reviews' });
    }

    const page = Math.max(parseInt(req.query.page, 10) || 1, 1);
    const limit = Math.min(Math.max(parseInt(req.query.limit, 10) || 20, 1), 50);
    const offset = (page - 1) * limit;
    // One to five stars, or no filter: the list and its total then always answer for the same thing.
    const askedRating = parseInt(req.query.rating, 10);
    const ratingFilter = askedRating >= 1 && askedRating <= 5 ? askedRating : null;

    // The business's own reviews, as its customers see them: the list, the average and the stars agree. (An owner's
    // personal task reviews are on their own profile, never here: they are not the business's to show or answer.)
    let query = supabaseAdmin
      .from('Review')
      .select(REVIEW_COLUMNS, { count: 'exact' })
      .eq('reviewee_id', businessId)
      .order('created_at', { ascending: false })
      .order('id', { ascending: false })
      .range(offset, offset + limit - 1);

    if (ratingFilter) {
      query = query.eq('rating', ratingFilter);
    }

    const [{ data: reviews, error, count }, numbers] = await Promise.all([query, businessReviews.listNumbers(businessId)]);

    // PGRST103: a page past the last one, which is an empty page.
    if (error && error.code !== 'PGRST103') {
      logger.error('Business reviews fetch error', { error: error.message, businessId });
      return res.status(500).json({ error: 'Failed to fetch reviews' });
    }

    // Hydrate reviewer info: a writer goes by their Local Profile, as on their posts and comments
    // (services/chatPeople.js).
    const reviewerIds = [...new Set((reviews || []).map(r => r.reviewer_id))];
    let reviewerMap = {};
    if (reviewerIds.length > 0) {
      const [{ data: reviewers }, people] = await Promise.all([
        supabaseAdmin
          .from('User')
          .select('id, username, name, first_name, last_name, profile_picture_url')
          .in('id', reviewerIds),
        loadChatPeople(reviewerIds),
      ]);
      (reviewers || []).forEach(u => { reviewerMap[u.id] = reviewerRow(u, people); });
    }

    // Hydrate gig info
    const gigIds = [...new Set((reviews || []).map(r => r.gig_id).filter(Boolean))];
    let gigMap = {};
    if (gigIds.length > 0) {
      const { data: gigs } = await supabaseAdmin
        .from('Gig')
        .select('id, title')
        .in('id', gigIds);
      (gigs || []).forEach(g => { gigMap[g.id] = g; });
    }

    const enriched = (reviews || []).map(r => ({
      ...r,
      reviewer: reviewerMap[r.reviewer_id] || null,
      reviewer_name: reviewerMap[r.reviewer_id]?.name ||
                     reviewerMap[r.reviewer_id]?.first_name ||
                     chosenUsernameOrNull(reviewerMap[r.reviewer_id]?.username) || 'Anonymous',
      reviewer_avatar: reviewerMap[r.reviewer_id]?.profile_picture_url || null,
      gig_title: gigMap[r.gig_id]?.title || null,
    }));

    res.json({
      reviews: enriched,
      total: count ?? (ratingFilter ? numbers.distribution?.[ratingFilter] : numbers.review_count) ?? 0,
      average_rating: numbers.average_rating,
      paid_customer_count: numbers.paid_customer_count,
      distribution: numbers.distribution,
      page,
      limit,
    });
  } catch (err) {
    logger.error('Business reviews error', { error: err.message });
    res.status(500).json({ error: 'Failed to fetch reviews' });
  }
});


/** The review being replied to, for someone who may reply for this business; answers the refusal itself and returns null otherwise. */
async function reviewToAnswer(req, res) {
  const { businessId, reviewId } = req.params;
  const access = await checkBusinessPermission(businessId, req.user.id, 'reviews.respond');
  if (!access.hasAccess) {
    res.status(403).json({ error: 'You do not have permission to respond to reviews' });
    return null;
  }
  const { data: review, error } = await supabaseAdmin
    .from('Review')
    .select('id, reviewee_id, reviewer_id, owner_response')
    .eq('id', reviewId)
    .single();
  if (error || !review) {
    res.status(404).json({ error: 'Review not found' });
    return null;
  }
  if (review.reviewee_id !== businessId) {
    res.status(403).json({ error: 'This review does not belong to this business' });
    return null;
  }
  return review;
}

/** The reply in a request, trimmed; answers the refusal itself and returns null when there is none to save. */
function replyText(req, res) {
  const response = req.body?.response;
  if (!response || typeof response !== 'string' || response.trim().length === 0) {
    res.status(400).json({ error: 'Response text is required' });
    return null;
  }
  if (response.length > 2000) {
    res.status(400).json({ error: 'Response must be under 2000 characters' });
    return null;
  }
  return response.trim();
}

/**
 * POST /:businessId/reviews/:reviewId/respond — the business's reply (reviews.respond). Sent again it replaces the reply, as
 * older apps edit one. The reviewer is told of the first.
 * PATCH the same path edits a reply there is; DELETE takes it away.
 */
const saveReply = (editing) => async (req, res) => {
  try {
    const { businessId, reviewId } = req.params;
    const userId = req.user.id;
    const text = replyText(req, res);
    if (!text) return;
    const review = await reviewToAnswer(req, res);
    if (!review) return;
    if (editing && !review.owner_response) {
      return res.status(404).json({ error: "This review has no reply yet.", code: 'NO_RESPONSE' });
    }

    const now = new Date().toISOString();
    const { data: saved, error: updateErr } = await supabaseAdmin
      .from('Review')
      .update({ owner_response: text, owner_responded_at: now, updated_at: now })
      .eq('id', reviewId)
      .select('owner_response, owner_responded_at')
      .maybeSingle();
    if (updateErr || !saved) {
      logger.error('Review respond error', { error: updateErr?.message, reviewId });
      return res.status(500).json({ error: 'Failed to save response' });
    }

    await writeAuditLog(businessId, userId, review.owner_response ? 'review.response_edited' : 'review.responded', 'review', reviewId, {
      response_preview: text.substring(0, 100),
    });
    logger.info('Review response saved', { businessId, reviewId, responderId: userId });
    res.json({ message: 'Response saved successfully', ...saved });
    if (!review.owner_response) businessReviews.notifyReplied({ reviewId, reviewerId: review.reviewer_id, businessUserId: businessId });
  } catch (err) {
    logger.error('Review respond error', { error: err.message });
    res.status(500).json({ error: 'Failed to save response' });
  }
};
/** The yes to a reply Ask got ready (`card_id`, services/ai/reviewReply.js): posts what that card holds, once. */
async function postReplyCard(req, res) {
  try {
    const { businessId, reviewId } = req.params;
    const review = await reviewToAnswer(req, res);
    if (!review) return;
    const done = await require('../services/ai/reviewReply').post({
      user: { id: req.user.id, role: req.user.role || null }, cardId: req.body.card_id, businessId, reviewId,
    });
    if (done.refused) {
      const [status, code, error] = done.refused;
      return res.status(status).json({ error, code });
    }
    const { state, ...saved } = done;
    if (state === 'posted') {
      await writeAuditLog(businessId, req.user.id, 'review.responded', 'review', reviewId, { response_preview: saved.owner_response.substring(0, 100), from: 'ask' });
      logger.info('Review response saved', { businessId, reviewId, responderId: req.user.id });
    }
    res.json({ message: 'Response saved successfully', ...saved });
    if (state === 'posted') businessReviews.notifyReplied({ reviewId, reviewerId: review.reviewer_id, businessUserId: businessId });
  } catch (err) {
    if (err.code && err.status) return res.status(err.status).json({ error: err.message, code: err.code });
    logger.error('Review reply card error', { error: err.message });
    res.status(500).json({ error: 'We couldn’t tell whether the reply was posted. Look at the review on the Reviews page.' });
  }
}
router.post('/:businessId/reviews/:reviewId/respond', verifyToken, (req, res) => (req.body?.card_id ? postReplyCard : saveReply(false))(req, res));
router.patch('/:businessId/reviews/:reviewId/respond', verifyToken, saveReply(true));

router.delete('/:businessId/reviews/:reviewId/respond', verifyToken, async (req, res) => {
  try {
    const { businessId, reviewId } = req.params;
    const review = await reviewToAnswer(req, res);
    if (!review) return;
    if (!review.owner_response) return res.status(404).json({ error: 'This review has no reply.', code: 'NO_RESPONSE' });

    const { error } = await supabaseAdmin
      .from('Review')
      .update({ owner_response: null, owner_responded_at: null, updated_at: new Date().toISOString() })
      .eq('id', reviewId);
    if (error) {
      logger.error('Review response removal error', { error: error.message, reviewId });
      return res.status(500).json({ error: 'Failed to remove response' });
    }
    await writeAuditLog(businessId, req.user.id, 'review.response_removed', 'review', reviewId, {});
    res.json({ message: 'Response removed', owner_response: null, owner_responded_at: null });
  } catch (err) {
    logger.error('Review response removal error', { error: err.message });
    res.status(500).json({ error: 'Failed to remove response' });
  }
});


// ============ FOLLOW / UNFOLLOW ============

/**
 * POST /:businessId/follow — Follow a business
 */
router.post('/:businessId/follow', verifyToken, async (req, res) => {
  try {
    const { businessId } = req.params;
    const userId = req.user.id;

    if (userId === businessId) {
      return res.status(400).json({ error: 'Cannot follow your own business' });
    }

    // Verify business exists
    const { data: biz } = await supabaseAdmin
      .from('User')
      .select('id')
      .eq('id', businessId)
      .eq('account_type', 'business')
      .single();
    if (!biz) return res.status(404).json({ error: 'Business not found' });

    // Upsert (ignore conflict on duplicate follow)
    const { error } = await supabaseAdmin
      .from('BusinessFollow')
      .upsert({ user_id: userId, business_user_id: businessId }, { onConflict: 'user_id,business_user_id' });
    if (error) throw error;

    res.json({ following: true });
  } catch (err) {
    logger.error('Follow error', { error: err.message });
    res.status(500).json({ error: 'Failed to follow business' });
  }
});

/**
 * DELETE /:businessId/follow — Unfollow a business
 */
router.delete('/:businessId/follow', verifyToken, async (req, res) => {
  try {
    const { businessId } = req.params;
    const userId = req.user.id;

    await supabaseAdmin
      .from('BusinessFollow')
      .delete()
      .eq('user_id', userId)
      .eq('business_user_id', businessId);

    res.json({ following: false });
  } catch (err) {
    logger.error('Unfollow error', { error: err.message });
    res.status(500).json({ error: 'Failed to unfollow business' });
  }
});

/**
 * GET /:businessId/follow/status — Check follow status + follower count
 */
router.get('/:businessId/follow/status', verifyToken, async (req, res) => {
  try {
    const { businessId } = req.params;
    const userId = req.user.id;

    const [followCheck, countResult] = await Promise.all([
      supabaseAdmin
        .from('BusinessFollow')
        .select('user_id')
        .eq('user_id', userId)
        .eq('business_user_id', businessId)
        .maybeSingle(),
      supabaseAdmin
        .from('BusinessFollow')
        .select('user_id', { count: 'exact', head: true })
        .eq('business_user_id', businessId),
    ]);

    res.json({
      following: !!followCheck.data,
      follower_count: countResult.count || 0,
    });
  } catch (err) {
    logger.error('Follow status error', { error: err.message });
    res.status(500).json({ error: 'Failed to get follow status' });
  }
});

// ============ BUSINESS PRIVATE (LEGAL / FINANCE) ============

// Keep the legal settings response independent of any other preferences stored on the business.
const BUSINESS_PRIVATE_FIELDS = 'business_user_id, legal_name, tax_id_last4, support_email, banking_info, legal_doc_ids, created_at, updated_at';

/**
 * GET /:businessId/private — Get sensitive business data
 * Requires sensitive.view permission (owner only by default)
 */
router.get('/:businessId/private', verifyToken, async (req, res) => {
  try {
    const { businessId } = req.params;
    const userId = req.user.id;

    const access = await checkBusinessPermission(businessId, userId, 'sensitive.view');
    if (!access.hasAccess) {
      return res.status(403).json({ error: 'No permission to view sensitive data' });
    }

    const { data: privateData, error } = await supabaseAdmin
      .from('BusinessPrivate')
      .select(BUSINESS_PRIVATE_FIELDS)
      .eq('business_user_id', businessId)
      .single();

    if (error && error.code !== 'PGRST116') {
      logger.error('Error fetching business private data', { error: error.message });
      return res.status(500).json({ error: 'Failed to fetch private data' });
    }

    res.json({ private: privateData || {} });
  } catch (err) {
    logger.error('Get business private error', { error: err.message });
    res.status(500).json({ error: 'Failed to fetch private data' });
  }
});

/**
 * PATCH /:businessId/private — Update sensitive business data
 * Requires sensitive.view permission (owner only by default)
 */
router.patch('/:businessId/private', verifyToken, async (req, res) => {
  try {
    const { businessId } = req.params;
    const userId = req.user.id;

    const access = await checkBusinessPermission(businessId, userId, 'sensitive.view');
    if (!access.hasAccess) {
      return res.status(403).json({ error: 'No permission to edit sensitive data' });
    }

    const privateFields = updateBusinessPrivateSchema.validate(req.body, { abortEarly: false });
    if (privateFields.error) {
      // Legal/contact values must not be echoed into error responses or logs.
      const details = privateFields.error.details.map(({ path, message }) => ({ field: path.join('.'), message }));
      return res.status(400).json({ error: details[0].message, code: 'INVALID_BUSINESS_PRIVATE', details });
    }

    const allowed = ['legal_name', 'tax_id_last4', 'support_email', 'banking_info', 'legal_doc_ids'];
    const updates = {};
    for (const key of allowed) {
      if (privateFields.value[key] !== undefined) updates[key] = privateFields.value[key];
    }
    updates.updated_at = new Date().toISOString();

    // Upsert — create if missing
    const { data: existing } = await supabaseAdmin
      .from('BusinessPrivate')
      .select('business_user_id')
      .eq('business_user_id', businessId)
      .maybeSingle();

    let result;
    if (existing) {
      const { data, error } = await supabaseAdmin
        .from('BusinessPrivate')
        .update(updates)
        .eq('business_user_id', businessId)
        .select(BUSINESS_PRIVATE_FIELDS)
        .single();
      if (error) throw error;
      result = data;
    } else {
      const { data, error } = await supabaseAdmin
        .from('BusinessPrivate')
        .insert({ business_user_id: businessId, ...updates })
        .select(BUSINESS_PRIVATE_FIELDS)
        .single();
      if (error) throw error;
      result = data;
    }

    await writeAuditLog(businessId, userId, 'update_private', 'BusinessPrivate', businessId, {
      fields: Object.keys(updates).filter(k => k !== 'updated_at'),
    });

    res.json({ private: result });
  } catch (err) {
    logger.error('Update business private error', { error: err.message });
    res.status(500).json({ error: 'Failed to update private data' });
  }
});

// ============ PROFILE VIEWS ============

const profileViewLimiter = rateLimit({
  windowMs: 60 * 1000,
  limit: 60,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  keyGenerator: (req) => `business-view:${clientIpKey(req)}:${req.user?.id || ''}`,
  message: { error: 'Too many requests. Please try again in a minute.', code: 'RATE_LIMITED' },
});

const inboxStartLimiter = rateLimit({
  windowMs: 60 * 1000,
  limit: 30,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  keyGenerator: (req) => `business-inbox-start:${req.user?.id || clientIpKey(req)}`,
  message: { error: 'Too many requests. Please try again in a minute.', code: 'RATE_LIMITED' },
});

const BUSINESS_UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * POST /:businessId/views — Log a profile view
 * No auth required — accepts optional viewer context. `source` is one of the allowlisted sources
 * (services/businessInsights/sources.js); any other is stored as direct_link.
 */
router.post('/:businessId/views', optionalAuth, profileViewLimiter, async (req, res) => {
  try {
    const businessId = String(req.params.businessId || '').toLowerCase();
    if (!BUSINESS_UUID_RE.test(businessId)) {
      return res.json({ logged: false });
    }
    const userId = req.user?.id || null;
    const source = insightSources.viewSourceOr(req.body?.source, 'direct_link');
    const viewerHomeId = req.body.viewer_home_id || null;

    // Don't log views from the business owner viewing their own profile
    if (userId && userId === businessId) {
      return res.json({ logged: false });
    }
    // Nor from its team (Wave F: its numbers are other people's visits). A check that fails logs nothing.
    if (userId) {
      const insider = await require('../services/businessMoney/shared').isBusinessInsider(businessId, userId).catch(() => true);
      if (insider) return res.json({ logged: false });
    }

    const funnel = require('../services/businessInsights/funnel');
    if (!(await funnel.isCountableBusiness(businessId).catch(() => false))) {
      return res.json({ logged: false });
    }
    if (funnel.sameVisit(readerKeyOf(req), businessId, source)) {
      return res.json({ logged: false });
    }

    const { error } = await supabaseAdmin
      .from('BusinessProfileView')
      .insert({
        business_user_id: businessId,
        viewer_user_id: userId,
        viewer_home_id: viewerHomeId,
        source,
      });
    if (error) throw error;

    res.json({ logged: true });
  } catch (err) {
    logger.error('Profile view log error', { error: err.message });
    res.status(500).json({ error: 'Failed to log view' });
  }
});

// ============ BUSINESS INBOX ============

/**
 * A quote request for the business's Insights (services.quote_requests): an audit line, as a one-tap service request
 * already writes, with where the conversation was opened from. A conversation opened from a known place without asking
 * for a quote is noted as 'inbox.started' (its way in only, never counted as a request). Not for its own team. Never
 * throws.
 */
async function recordQuoteAsk(businessId, userId, itemId, source = null, action = 'quote.asked', { allowSource = true } = {}) {
  try {
    const normalizedBusinessId = String(businessId || '').toLowerCase();
    const normalizedItemId = itemId ? String(itemId).toLowerCase() : '';
    if (await require('../services/businessMoney/shared').isBusinessInsider(normalizedBusinessId, userId)) return;
    let effectiveSource = allowSource ? source : null;
    if (allowSource) {
      const quotes = require('../services/quotes/quotes');
      if (!quotes.DISCOVERED_SOURCES.has(effectiveSource)) {
        const discoveredView = await quotes.firstDiscoveryViewSource(normalizedBusinessId, userId);
        if (discoveredView) effectiveSource = discoveredView;
      }
    }
    if (action === 'inbox.started' && !effectiveSource) return;
    const funnel = require('../services/businessInsights/funnel');
    if (funnel.seenRecently(`inbox_audit|${userId}|${normalizedBusinessId}|${action}|${normalizedItemId}`)) return;
    await writeAuditLog(normalizedBusinessId, userId, action, itemId ? 'BusinessCatalogItem' : null, itemId || null,
      { ...(itemId ? { item_id: itemId } : {}), ...(effectiveSource ? { source: effectiveSource } : {}) });
  } catch (err) {
    logger.warn('Quote ask not recorded', { businessId, error: err.message });
  }
}

/**
 * POST /:businessId/inbox/start — Open (or start) the signed-in person's conversation with a business.
 * Body: { subject?, catalog_item_id?, intent?: 'quote', source? }. `source` (where the person opened it from; Wave F)
 * is one of services/businessInsights/sources.js INQUIRY_SOURCES. Answers { roomId, existing, draft_text }: draft_text is what "Ask for a quote"
 * puts in the message box, unsent, naming the service when there is one.
 */
router.post('/:businessId/inbox/start', verifyToken, inboxStartLimiter, async (req, res) => {
  try {
    const businessId = String(req.params.businessId || '').toLowerCase();
    const userId = req.user.id;
    const { subject, catalog_item_id: itemId } = req.body || {};

    // Same gates as POST /api/chat/direct, which this route parallels.
    if (req.user.accountType === 'curator') {
      return res.status(403).json({ error: 'This account cannot send messages' });
    }

    const readItem = itemId && !Joi.string().uuid().validate(itemId).error
      ? supabaseAdmin.from('BusinessCatalogItem').select('name').eq('id', itemId).eq('business_user_id', businessId)
        .eq('status', 'active').maybeSingle()
      : { data: null };
    // Verify business exists. A draft isn't public (its profile answers 404), so it takes no inquiries.
    const [{ data: biz }, { data: item }] = await Promise.all([
      supabaseAdmin
        .from('User')
        .select('id, name')
        .eq('id', businessId)
        .eq('account_type', 'business')
        .maybeSingle(),
      readItem,
    ]);
    if (!biz || await isUnpublishedBusiness(businessId)) return res.status(404).json({ error: 'Business not found' });

    const { isBlocked } = require('../services/blockService');
    if (await isBlocked(userId, businessId)) {
      return res.status(403).json({ error: "You can't message this person." });
    }

    // The conversation of exactly these two, found or made under the pair lock (get_or_create_direct_chat): inquiries
    // sent at once (a double tap, a silent re-send) find one room, and it is the one the business's quotes and invoices
    // come to. A new room takes the inquiry's name.
    const { data: roomId, error: roomErr } = await supabaseAdmin.rpc('get_or_create_direct_chat', {
      p_user_id_1: userId,
      p_user_id_2: businessId,
    });
    if (roomErr || !roomId) throw roomErr || new Error('No inquiry room returned');
    const { data: room } = await supabaseAdmin.from('ChatRoom').select('name, message_count').eq('id', roomId).maybeSingle();
    const existing = Boolean(room?.name) || Number(room?.message_count || 0) > 0;
    if (!existing) {
      await supabaseAdmin
        .from('ChatRoom')
        .update({ name: (typeof subject === 'string' && subject.trim().slice(0, 255)) || `Inquiry to ${biz.name}` })
        .eq('id', roomId)
        .is('name', null);
    }

    res.json({ roomId, existing, draft_text: askForQuote.draftText(item?.name) });
    // A Task outreach draft is unsent. Only chat can confirm an actual request.
    if (req.body?.source === 'gig_outreach') return;
    // "Ask for a quote" (the app says so, or names a service) is a quote request in the business's Insights (Wave F),
    // and where the person opened the conversation from (`source`, allowlisted) becomes their way in if they become a
    // customer (quotes.recordQuoteCustomer).
    const source = insightSources.INQUIRY_SOURCES.includes(req.body?.source) ? req.body.source : null;
    // Only record an initial attribution source when opening a new conversation; reopening an existing room
    // cannot retroactively inject a different attribution source for commission pricing.
    if (req.body?.intent === 'quote' || item) {
      void recordQuoteAsk(businessId, userId, item ? itemId : null, source, 'quote.asked', { allowSource: !existing });
    } else if (!existing) {
      void recordQuoteAsk(businessId, userId, null, source, 'inbox.started', { allowSource: true });
    }
  } catch (err) {
    if (err.code === 'BLOCK_CHECK_UNAVAILABLE') return res.status(503).json({ error: err.message, code: err.code });
    logger.error('Business inbox start error', { error: err.message });
    res.status(500).json({ error: 'Failed to start conversation' });
  }
});

// ============ INSIGHTS / ANALYTICS ============

/**
 * GET /:businessId/insights — Profile views, followers, review trends
 * Query: ?period=7d|30d|90d (default 30d)
 *
 * While business_insights_v2 is on (Wave F), the full Insights payload (services/businessInsights): these keys keep
 * their shapes and the Wave F sections are added. Off, the payload below, unchanged.
 */
router.get('/:businessId/insights', verifyToken, async (req, res) => {
  try {
    const { businessId } = req.params;
    const userId = req.user.id;

    if (await businessInsights.v2On(businessId)) return await businessInsights.respond(req, res);

    // Permission check
    const access = await checkBusinessPermission(businessId, userId, 'insights.view');
    if (!access.hasAccess) {
      return res.status(403).json({ error: 'You do not have permission to view insights' });
    }

    const periodMap = { '7d': 7, '30d': 30, '90d': 90 };
    const periodKey = req.query.period || '30d';
    const days = periodMap[periodKey] || 30;
    const since = new Date();
    since.setDate(since.getDate() - days);
    const sinceISO = since.toISOString();

    // Previous period for comparison
    const prevSince = new Date();
    prevSince.setDate(prevSince.getDate() - days * 2);
    const prevSinceISO = prevSince.toISOString();

    // Run all queries in parallel
    const [
      viewsResult,
      prevViewsResult,
      followersResult,
      prevFollowersResult,
      totalFollowersResult,
      reviewsResult,
      prevReviewsResult,
      viewsByDayResult,
      viewsBySourceResult,
    ] = await Promise.all([
      // Views in current period
      supabaseAdmin
        .from('BusinessProfileView')
        .select('id', { count: 'exact', head: true })
        .eq('business_user_id', businessId)
        .gte('viewed_at', sinceISO),

      // Views in previous period
      supabaseAdmin
        .from('BusinessProfileView')
        .select('id', { count: 'exact', head: true })
        .eq('business_user_id', businessId)
        .gte('viewed_at', prevSinceISO)
        .lt('viewed_at', sinceISO),

      // New followers in current period
      supabaseAdmin
        .from('BusinessFollow')
        .select('user_id', { count: 'exact', head: true })
        .eq('business_user_id', businessId)
        .gte('created_at', sinceISO),

      // New followers in previous period
      supabaseAdmin
        .from('BusinessFollow')
        .select('user_id', { count: 'exact', head: true })
        .eq('business_user_id', businessId)
        .gte('created_at', prevSinceISO)
        .lt('created_at', sinceISO),

      // Total followers
      supabaseAdmin
        .from('BusinessFollow')
        .select('user_id', { count: 'exact', head: true })
        .eq('business_user_id', businessId),

      // Reviews in current period
      supabaseAdmin
        .from('Review')
        .select('id, rating', { count: 'exact' })
        .eq('reviewee_id', businessId)
        .gte('created_at', sinceISO),

      // Reviews in previous period
      supabaseAdmin
        .from('Review')
        .select('id', { count: 'exact', head: true })
        .eq('reviewee_id', businessId)
        .gte('created_at', prevSinceISO)
        .lt('created_at', sinceISO),

      // Views by day (for chart)
      supabaseAdmin
        .from('BusinessProfileView')
        .select('viewed_at')
        .eq('business_user_id', businessId)
        .gte('viewed_at', sinceISO)
        .order('viewed_at'),

      // Views by source
      supabaseAdmin
        .from('BusinessProfileView')
        .select('source')
        .eq('business_user_id', businessId)
        .gte('viewed_at', sinceISO),
    ]);

    // Aggregate views by day → array of { date, count }
    const viewsByDayMap = {};
    for (const v of (viewsByDayResult.data || [])) {
      const day = v.viewed_at.substring(0, 10); // YYYY-MM-DD
      viewsByDayMap[day] = (viewsByDayMap[day] || 0) + 1;
    }
    const viewsByDay = Object.entries(viewsByDayMap)
      .map(([date, count]) => ({ date, count }))
      .sort((a, b) => a.date.localeCompare(b.date));

    // Aggregate views by source → array of { source, count }
    const viewsBySourceMap = {};
    for (const v of (viewsBySourceResult.data || [])) {
      const src = v.source || 'direct_link';
      viewsBySourceMap[src] = (viewsBySourceMap[src] || 0) + 1;
    }
    const viewsBySource = Object.entries(viewsBySourceMap)
      .map(([source, count]) => ({ source, count }))
      .sort((a, b) => b.count - a.count);

    // Calculate average rating for period reviews
    const periodReviews = reviewsResult.data || [];
    const avgRating = periodReviews.length > 0
      ? periodReviews.reduce((sum, r) => sum + (r.rating || 0), 0) / periodReviews.length
      : null;

    // Calculate trend percentages
    const calcTrend = (current, previous) => {
      if (previous === 0) return current > 0 ? 100 : 0;
      return Math.round(((current - previous) / previous) * 100);
    };

    const views = viewsResult.count || 0;
    const prevViews = prevViewsResult.count || 0;
    const newFollowers = followersResult.count || 0;
    const prevNewFollowers = prevFollowersResult.count || 0;
    const reviewCount = reviewsResult.count || 0;
    const prevReviewCount = prevReviewsResult.count || 0;

    res.json({
      period: periodKey,
      days,
      views: {
        total: views,
        trend: calcTrend(views, prevViews),
        by_day: viewsByDay,
        by_source: viewsBySource,
      },
      followers: {
        total: totalFollowersResult.count || 0,
        new: newFollowers,
        trend: calcTrend(newFollowers, prevNewFollowers),
      },
      reviews: {
        count: reviewCount,
        trend: calcTrend(reviewCount, prevReviewCount),
        average_rating: avgRating,
      },
    });
  } catch (err) {
    logger.error('Insights error', { error: err.message });
    res.status(500).json({ error: 'Failed to fetch insights' });
  }
});

/**
 * GET /:businessId/local-potential — verified homes near the business, banded (never a count below 10 or an exact
 * one above), and the local requests in its categories (Wave F, spec 4.3). insights.view; behind business_insights_v2.
 */
router.get('/:businessId/local-potential', verifyToken, async (req, res) => {
  try {
    if (!(await businessInsights.v2On(req.params.businessId))) return res.status(404).json({ error: 'Not found', code: 'NOT_FOUND' });
    return await businessInsights.respondLocalPotential(req, res);
  } catch (err) {
    logger.error('Local potential error', { error: err.message });
    return res.status(500).json({ error: 'Failed to load local potential' });
  }
});

/**
 * GET and PATCH /:businessId/owner-letter — how often the letter about the business's week comes to its owner's Mail:
 * { owner_letter: 'weekly' | 'monthly' | 'off', yours }. Anyone who may see Insights reads it; only the owner it comes to
 * changes it.
 */
router.get('/:businessId/owner-letter', verifyToken, async (req, res) => {
  try {
    const businessId = String(req.params.businessId).toLowerCase();
    if (!(await businessInsights.v2On(businessId))) return res.status(404).json({ error: 'Not found', code: 'NOT_FOUND' });
    const access = await checkBusinessPermission(businessId, req.user.id, 'insights.view');
    if (!access.hasAccess) return res.status(403).json({ error: 'You do not have permission to view insights' });
    return res.json(await ownerLetter.settingOf(businessId, req.user.id));
  } catch (err) {
    logger.error('Owner letter setting unread', { error: err.message });
    return res.status(500).json({ error: "We couldn't load this right now. Please try again." });
  }
});

router.patch('/:businessId/owner-letter', verifyToken, validate(Joi.object({ owner_letter: Joi.string().valid(...ownerLetter.CHOICES).required() })), async (req, res) => {
  try {
    const businessId = String(req.params.businessId).toLowerCase();
    if (!(await businessInsights.v2On(businessId))) return res.status(404).json({ error: 'Not found', code: 'NOT_FOUND' });
    const { yours } = await ownerLetter.settingOf(businessId, req.user.id);
    if (!yours) return res.status(403).json({ error: 'Only the owner this letter comes to can change it.' });
    await ownerLetter.setLetter(businessId, req.body.owner_letter);
    return res.json({ owner_letter: req.body.owner_letter, yours: true });
  } catch (err) {
    logger.error('Owner letter setting not saved', { error: err.message });
    return res.status(500).json({ error: "We couldn't save this right now. Please try again." });
  }
});

/**
 * GET and PATCH /:businessId/assistant-pause — the business's own pause of what Pantopus does for it (services/ai/businessPause.js):
 * { paused: { since, line } | null, line, question: { title, text } }. Both for whoever may edit the business's page, asked
 * again at each press. PATCH { paused } answers how it is afterwards, also when a colleague was first.
 */
const pauseRoute = (change) => async (req, res) => {
  const businessId = String(req.params.businessId).toLowerCase();
  res.set('Cache-Control', 'private, no-store');
  try {
    const acting = await actingForBusiness({ businessUserId: businessId, actorUserId: req.user.id, permission: businessPause.PAUSE_PERMISSION });
    if (!acting.ok) return res.status(acting.status).json({ error: acting.error, code: acting.code });
    if (change) await businessPause.setPaused(businessId, req.user.id, req.body.paused);
    return res.json(await businessPause.setting(businessId, req.user));
  } catch (err) {
    logger.error('Business pause failed', { businessId, error: err.message });
    return res.status(503).json({ error: change ? "We couldn't save this right now. Please try again." : "We couldn't load this right now. Please try again." });
  }
};
router.get('/:businessId/assistant-pause', verifyToken, pauseRoute(false));
router.patch('/:businessId/assistant-pause', verifyToken, validate(Joi.object({ paused: Joi.boolean().strict().required() })), pauseRoute(true));

/**
 * Rate limiter for public events: 60 a minute per network address and signed-in person (they are fire-and-forget
 * taps; a real person never needs more).
 */
const publicEventLimiter = rateLimit({
  windowMs: 60 * 1000,
  limit: 60,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  keyGenerator: (req) => `business-public-event:${clientIpKey(req)}:${req.user?.id || ''}`,
  message: { error: 'Too many requests. Please try again in a minute.', code: 'RATE_LIMITED' },
});

const publicEventSchema = Joi.object({
  event: Joi.string().valid(...insightSources.PUBLIC_EVENTS).required(),
  source: Joi.string().valid(...insightSources.PUBLIC_EVENT_SOURCES).required(),
});

/**
 * POST /:businessId/public-events — { event, source }: a tap on a business's map card or page (Wave F, spec 4.1).
 * Counted for the business only (AnalyticsEvent with user_id = the business, the event and the source; never who
 * tapped, their address or their device), and only for a published business. Taps by its own team, and the same tap
 * again within a few seconds, aren't counted. Always 204 once the body is valid: the app never waits on it.
 */
router.post('/:businessId/public-events', optionalAuth, publicEventLimiter, validate(publicEventSchema), async (req, res) => {
  const { businessId } = req.params;
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(String(businessId))) return res.status(204).end();
  res.status(204).end();
  try {
    if (!(await businessInsights.v2On(businessId))) return;
    // Who tapped, only to tell a repeated tap apart, and only in this process's memory.
    const viewerKey = readerKeyOf(req);
    await require('../services/businessInsights/funnel').recordPublicEvent({
      businessId, event: req.body.event, source: req.body.source, viewerId: req.user?.id || null, viewerKey,
    });
  } catch (err) {
    logger.warn('Business public event not counted', { businessId, error: err.message });
  }
});

// ============ BUSINESS POSTS ============

/**
 * POST /:businessId/posts
 * Businesses reply; they don't post to the Place feed (docs/product/pulse-build/02-contract.md,
 * BUSINESS_CANNOT_POST). Older apps still call this, so it answers with the reason. The business
 * page keeps showing earlier posts (GET below).
 */
router.post('/:businessId/posts', verifyToken, async (req, res) => {
  try {
    const access = await checkBusinessPermission(req.params.businessId, req.user.id, 'profile.edit');
    if (!access.hasAccess) {
      return res.status(403).json({ error: 'You need at least editor role to post as this business' });
    }
    res.status(403).json({
      error: require('./posts').BUSINESS_CANNOT_POST_ERROR,
      code: 'BUSINESS_CANNOT_POST',
    });
  } catch (err) {
    logger.error('Business post permission error', { error: err.message, businessId: req.params.businessId });
    res.status(500).json({ error: 'Failed to create business post' });
  }
});

/**
 * GET /:businessId/plans[?biz=1]
 * The business's upcoming plans for its page (Plans with businesses, board B6): `{ items: PlanCard[], plans_hosted }`,
 * soonest first. Empty unless the viewer has the switch, the app says it can draw a business's plan (`biz=1`),
 * and the business may still host; 404 while Plans itself is off for the viewer. services/plans/planService.js
 * decides what each viewer may see.
 */
router.get('/:businessId/plans', verifyToken, require('../middleware/requireFeatureFlag')('plans'), async (req, res) => {
  try {
    const { loadViewer } = require('../services/plans/planViewer');
    const planService = require('../services/plans/planService');
    const viewer = await loadViewer({ ...req.user, plansBiz: req.query.biz === '1', plansMore: req.query.more === '1' });
    res.json(await planService.listForBusiness(viewer, req.params.businessId));
  } catch (err) {
    logger.error('Error fetching business plans', { error: err.message, businessId: req.params.businessId });
    res.status(500).json({ error: 'Failed to fetch plans' });
  }
});

/**
 * GET /:businessId/posts
 * Get posts authored by this business.
 */
router.get('/:businessId/posts', verifyToken, async (req, res) => {
  try {
    const { businessId } = req.params;
    const userId = req.user.id;

    const access = await checkBusinessPermission(businessId, userId);
    if (!access.hasAccess) {
      return res.status(403).json({ error: 'No access to this business' });
    }

    const page = Math.max(parseInt(req.query.page, 10) || 1, 1);
    const pageSize = Math.min(Math.max(parseInt(req.query.page_size, 10) || 20, 1), 50);

    const { data: posts, error, count } = await (await postScopeAccess(req.user.id)).query(supabaseAdmin
      .from('Post')
      .select('id, title, content, post_type, like_count, comment_count, created_at, media_urls', { count: 'exact' }))
      .eq('business_author_id', businessId)
      .is('archived_at', null)
      .order('created_at', { ascending: false })
      .range((page - 1) * pageSize, page * pageSize - 1);

    if (error) {
      logger.error('Error fetching business posts', { error: error.message });
      return res.status(500).json({ error: 'Failed to fetch posts' });
    }

    res.json({
      posts: posts || [],
      pagination: {
        page,
        page_size: pageSize,
        total_count: count || 0,
        total_pages: Math.ceil((count || 0) / pageSize),
      },
    });
  } catch (err) {
    logger.error('Business posts fetch error', { error: err.message });
    res.status(500).json({ error: 'Failed to fetch business posts' });
  }
});

/**
 * GET /:businessId/matched-posts
 * Get posts that mention, venue-tag, or match this business, along with Wave B
 * weekly reply quota, per-post eligibility, and attachment choices.
 */
router.get('/:businessId/matched-posts', verifyToken, async (req, res) => {
  try {
    const { businessId } = req.params;
    const userId = req.user.id;

    const acting = await actingForBusiness({
      businessUserId: businessId,
      actorUserId: userId,
      permission: null,
      needsVerified: false,
    });
    if (!acting.ok) {
      return res.status(acting.status).json({ error: acting.error, code: acting.code });
    }

    const page = Math.max(parseInt(req.query.page, 10) || 1, 1);
    const pageSize = Math.min(Math.max(parseInt(req.query.page_size, 10) || 20, 1), 50);

    // With business replies off, the list is the one from before them: none of their reads are made. On, a quota or
    // attachment read that fails leaves that part unknown (null), and the list still answers.
    const repliesEnabled = await isFeatureEnabled('business_pulse_replies', userId);
    const unknown = (what) => (err) => {
      logger.warn(`Business reply ${what} not read`, { businessId, error: err.message });
      return null;
    };
    const [replyAccess, weeklyReplies, attachmentChoices, locationsRes, commentMentionRes, teamRes] = !repliesEnabled
      ? [{ hasAccess: false }, null, null, { data: [] }, { data: [] }, { data: [] }]
      : await Promise.all([
        // The team seat and the verified page were checked above: only the permission is left to ask.
        acting.business.verified
          ? checkBusinessPermission(businessId, userId, 'pulse.reply').catch(() => ({ hasAccess: false }))
          : { hasAccess: false },
        businessPulseReplies.getWeeklyReplyQuota(businessId).catch(unknown('quota')),
        businessPulseReplies.getReplyAttachmentChoices(businessId).catch(unknown('attachments')),
        supabaseAdmin
          .from('BusinessLocation')
          .select('place_ref')
          .eq('business_user_id', businessId)
          .eq('is_active', true)
          .not('place_ref', 'is', null),
        supabaseAdmin
          .from('PostComment')
          .select('post_id, user_id')
          .eq('is_deleted', false)
          .contains('mentioned_business_ids', [businessId])
          .order('created_at', { ascending: false })
          .limit(50),
        supabaseAdmin
          .from('BusinessTeam')
          .select('user_id')
          .eq('business_user_id', businessId)
          .eq('is_active', true),
      ]);

    const placeRefList = [...new Set((locationsRes.data || []).map((l) => l.place_ref).filter(Boolean))];
    // A team member's own mention of the business isn't one (businessPulseReplies.evaluateReplyEligibility).
    const team = new Set((teamRes.data || []).map((member) => String(member.user_id)));
    const commentMentionPostIds = [...new Set((commentMentionRes.data || [])
      .filter((c) => !team.has(String(c.user_id))).map((c) => c.post_id).filter(Boolean))];
    const scope = await postScopeAccess(userId);
    const selectCols = `${POST_READ_SELECT}, title, content, post_type, like_count, comment_count, created_at, place_ref, matched_business_ids, post_metadata, creator:user_id (id, name, username, profile_picture_url)`;

    // Matching reads only a post's place and category, so it also matches posts meant for
    // connections or a household. A business sees only Place posts its team member may read.
    const matchedQuery = scope.query(supabaseAdmin
      .from('Post')
      .select(selectCols, { count: 'exact' }))
      .contains('matched_business_ids', [businessId])
      .contains('distribution_targets', ['place'])
      .is('archived_at', null)
      .order('created_at', { ascending: false })
      .range((page - 1) * pageSize, page * pageSize - 1);

    // The first page also lists the Place posts that mention this business (in the post or in a reply to it) or are
    // tagged at one of its places.
    const alsoRead = (narrow) => narrow(scope.query(supabaseAdmin.from('Post').select(selectCols)))
      .contains('distribution_targets', ['place'])
      .is('archived_at', null)
      .order('created_at', { ascending: false })
      .limit(20);
    const extraQueries = page !== 1 || !repliesEnabled ? [] : [
      alsoRead((query) => query.contains('post_metadata', { mentioned_business_ids: [businessId] })),
      ...(placeRefList.length ? [alsoRead((query) => query.in('place_ref', placeRefList))] : []),
      ...(commentMentionPostIds.length ? [alsoRead((query) => query.in('id', commentMentionPostIds.slice(0, 30)))] : []),
    ];

    const [matchedRes, ...extraRes] = await Promise.all([matchedQuery, ...extraQueries]);
    if (matchedRes.error) {
      logger.error('Error fetching matched posts', { error: matchedRes.error.message });
      return res.status(500).json({ error: 'Failed to fetch matched posts' });
    }

    const mergedById = new Map();
    for (const p of matchedRes.data || []) mergedById.set(String(p.id), p);
    for (const r of extraRes) {
      if (r.error) logger.warn('Mentions of the business not read', { businessId, error: r.error.message });
      for (const p of r.data || []) {
        if (!mergedById.has(String(p.id))) mergedById.set(String(p.id), p);
      }
    }
    // Page two starts after page one's matches, so none of them may be left off for a mention.
    const mergedPosts = [...mergedById.values()]
      .sort((a, b) => new Date(b.created_at || 0).getTime() - new Date(a.created_at || 0).getTime());

    const readable = await readablePosts(mergedPosts, userId);
    const readableIds = readable.map((p) => p.id);

    const [people, bizCommentsRes] = await Promise.all([
      loadChatPeople(readable.map((post) => post.creator?.id)),
      readableIds.length
        ? supabaseAdmin
          .from('PostComment')
          .select('post_id, parent_comment_id')
          .in('post_id', readableIds)
          .eq('user_id', businessId)
          .eq('identity_context_type', 'business')
          .eq('is_deleted', false)
        : Promise.resolve({ data: [] }),
    ]);

    const repliedPostIds = new Set(
      (bizCommentsRes.data || []).filter((c) => !c.parent_comment_id).map((c) => String(c.post_id)),
    );
    const mentionIdSet = new Set(commentMentionPostIds.map(String));
    const placeRefSet = new Set(placeRefList);
    const canReplyAsBusiness = Boolean(repliesEnabled && replyAccess.hasAccess);
    const verificationRequired = !acting.business.verified;

    res.json({
      // With business replies off, the list is the one from before them.
      ...(repliesEnabled ? {
        weekly_replies: weeklyReplies,
        can_reply_as_business: canReplyAsBusiness,
        verification_required: verificationRequired,
        attachment_choices: canReplyAsBusiness ? attachmentChoices : null,
      } : {}),
      posts: readable.map((post) => {
        const { id, title, content, post_type, like_count, comment_count, created_at, user_id, creator } = post;
        const postMentions = Array.isArray(post.post_metadata?.mentioned_business_ids) ? post.post_metadata.mentioned_business_ids.map(String) : [];
        const isMention = mentionIdSet.has(String(id)) || postMentions.includes(String(businessId));
        const isPlaceTag = Boolean(post.place_ref && placeRefSet.has(post.place_ref));
        const replyBasis = isMention ? 'mention' : isPlaceTag ? 'place_tag' : 'organic_match';
        const alreadyReplied = repliedPostIds.has(String(id));
        const capped = replyBasis === 'organic_match' && weeklyReplies != null && weeklyReplies.remaining <= 0;
        const canReply = canReplyAsBusiness && !alreadyReplied && !capped && businessPulseReplies.isPostPubliclyEligible(post);

        return {
          id,
          title,
          content,
          post_type,
          like_count,
          comment_count,
          created_at,
          user_id,
          creator: chatPersonRow(creator, people),
          ...(repliesEnabled ? { reply_basis: replyBasis, already_replied: alreadyReplied, can_reply: canReply } : {}),
        };
      }),
      pagination: {
        page,
        page_size: pageSize,
        total_count: Math.max(matchedRes.count || 0, readable.length),
        total_pages: Math.ceil(Math.max(matchedRes.count || 0, readable.length) / pageSize),
      },
    });
  } catch (err) {
    logger.error('Matched posts fetch error', { error: err.message });
    res.status(500).json({ error: 'Failed to fetch matched posts' });
  }
});

// ============ BUSINESS STRIPE CONNECT ============
// A business has a payout account of its own (founder decision 2026-10-09: the account that receives the money holds
// the balance, gets the payouts and is the 1099-K payee). Its primary owner sets it up here, and Stripe collects the
// business's legal name and EIN, or the owner's SSN for a sole proprietor. Once Stripe enables its payouts, invoice
// payments go to it, and its balance and payouts are in Stripe's Express dashboard. Until then invoice payments go to
// the primary owner's wallet (see getBusinessPrimaryOwnerId).

/**
 * The primary owner of the business, when the caller is that owner and may manage its payments; otherwise a response is
 * sent and null returned.
 */
async function requirePrimaryOwner(req, res, deniedMessage) {
  const { businessId } = req.params;
  const userId = req.user.id;

  const access = await checkBusinessPermission(businessId, userId, 'finance.manage');
  if (!access.hasAccess || !access.isOwner) {
    res.status(403).json({ error: deniedMessage });
    return null;
  }
  const primaryOwnerId = await getBusinessPrimaryOwnerId(businessId);
  if (primaryOwnerId !== userId) {
    res.status(403).json({
      error: "Only the business's primary owner can manage its payout account.",
      code: 'NOT_PRIMARY_OWNER',
    });
    return null;
  }
  return userId;
}

/**
 * POST /:businessId/stripe/connect
 * Create the business's own Stripe Connect payout account. Its Express dashboard signs in with the owner's email.
 */
router.post('/:businessId/stripe/connect', verifyToken, async (req, res) => {
  try {
    const { businessId } = req.params;
    const ownerId = await requirePrimaryOwner(req, res, 'Only the business owner can connect a Stripe account');
    if (!ownerId) return;

    const { data: owner } = await supabaseAdmin
      .from('User')
      .select('email, name')
      .eq('id', ownerId)
      .maybeSingle();

    if (!owner) {
      return res.status(404).json({ error: 'Business not found' });
    }

    const result = await stripeService.createConnectAccount(businessId, {
      email: owner.email,
      country: req.body.country || 'US',
      // Unless the app says, Stripe's onboarding asks whether the business is a company or a sole proprietor.
      business_type: req.body.businessType || null,
    });

    if (!result.success) {
      return res.status(400).json({ error: result.error });
    }

    await writeAuditLog(businessId, ownerId, 'stripe_connect', 'StripeAccount', result.account?.id, {});

    res.status(201).json({
      message: 'Stripe payout account created',
      account: result.account,
      stripeAccountId: result.stripeAccountId,
    });
  } catch (err) {
    logger.error('Business Stripe connect error', { error: err.message, businessId: req.params.businessId });
    if (err.message?.includes('signed up for Connect')) {
      return res.status(503).json({
        error: 'Stripe Connect is not enabled',
        code: 'connect_not_enabled',
      });
    }
    res.status(500).json({ error: 'Failed to create the Stripe payout account' });
  }
});

/**
 * GET /:businessId/stripe/account
 * The business's own payout account status (404 when it has none: invoice payments go to the primary owner's wallet).
 * The primary owner sees the account; the rest of the crew see only whether it can take payments and pay out.
 */
router.get('/:businessId/stripe/account', verifyToken, async (req, res) => {
  try {
    const { businessId } = req.params;
    const userId = req.user.id;

    const access = await checkBusinessPermission(businessId, userId);
    if (!access.hasAccess) {
      return res.status(403).json({ error: 'No access to this business' });
    }

    const result = await stripeService.getConnectAccount(businessId);

    if (!result.success) {
      return res.status(404).json({ error: result.error });
    }

    const primaryOwnerId = await getBusinessPrimaryOwnerId(businessId);
    const { account } = result;
    res.json({
      account: primaryOwnerId === userId
        ? account
        : {
          charges_enabled: account.charges_enabled,
          payouts_enabled: account.payouts_enabled,
          details_submitted: account.details_submitted,
        },
    });
  } catch (err) {
    logger.error('Business Stripe account error', { error: err.message });
    res.status(500).json({ error: 'Failed to get the Stripe payout account' });
  }
});

/**
 * POST /:businessId/stripe/refresh-link
 * Refresh the onboarding link for the business's own Stripe payout account.
 */
router.post('/:businessId/stripe/refresh-link', verifyToken, async (req, res) => {
  try {
    const { businessId } = req.params;
    const ownerId = await requirePrimaryOwner(req, res, 'Only the business owner can manage Stripe');
    if (!ownerId) return;

    // The crew dashboard's Payments tab: /app/businesses/:id has no page of its own, so Stripe sent people to a 404.
    const tab = `/app/businesses/${businessId}/dashboard?tab=payments&onboarding=`;
    const result = await stripeService.createAccountLink(businessId, ...payoutSetup.returnPages(req.body?.platform, [`${tab}success`, `${tab}refresh`]));

    res.json({ accountLink: result.url, expiresAt: result.expiresAt });
  } catch (err) {
    logger.error('Business Stripe refresh link error', { error: err.message });
    res.status(500).json({ error: 'Failed to create onboarding link' });
  }
});

/**
 * POST /:businessId/stripe/dashboard-link
 * Create an Express dashboard link for the business's own Stripe payout account: its balance and payouts.
 */
router.post('/:businessId/stripe/dashboard-link', verifyToken, async (req, res) => {
  try {
    const ownerId = await requirePrimaryOwner(req, res, 'Only the business owner can open the Stripe dashboard');
    if (!ownerId) return;

    const result = await stripeService.createLoginLink(req.params.businessId);

    res.json({ dashboardUrl: result.url });
  } catch (err) {
    logger.error('Business Stripe dashboard link error', { error: err.message });
    res.status(500).json({ error: 'Failed to create dashboard link' });
  }
});

// ============ BUSINESS INVOICES ============
// Invoices, pay-links, the counter QR, refunds, the statement and the customer list are in routes/businessMoney.js,
// mounted before this router (Wave A, unified business money).

module.exports = router;
