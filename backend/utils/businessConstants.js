/**
 * Business constants shared across routes and utilities.
 */

// Usernames that conflict with application routes or reserved paths.
const RESERVED_USERNAMES = new Set([
  'search', 'map', 'new', 'api', 'admin', 'settings', 'public', 'private',
  'dashboard', 'discover', 'explore', 'login', 'signup', 'register', 'auth',
  'account', 'help', 'support', 'about', 'terms', 'privacy', 'billing', 'cards',
  'team', 'inbox', 'chat', 'mail', 'mailbox', 'gigs', 'feed', 'pulse',
  'home', 'homes', 'businesses', 'business', 'notifications', 'profile',
  'pantopus', 'app', 'status', 'docs', 'blog', 'press', 'careers', 'verify',
  'founding', 'reviews', 'catalog', 'pages', 'insights', 'payments', 'locations',
  'sitemap',
]);

// Valid business entity types. Drives fee rates, payment modes, and UX flows.
const ENTITY_TYPES = new Set([
  'for_profit',
  'home_service',
  'nonprofit_501c3',
  'religious_org',
  'community_group',
  'sole_proprietor',
  'pop_up_temporary',
  'franchise_location',
]);

// Entity type config for backend fee/validation logic
const ENTITY_TYPE_CONFIG = {
  for_profit:         { defaultFeePct: 15, requiresPhysicalLocation: true },
  home_service:       { defaultFeePct: 15, requiresPhysicalLocation: false },
  nonprofit_501c3:    { defaultFeePct: 3,  requiresPhysicalLocation: false },
  religious_org:      { defaultFeePct: 0,  requiresPhysicalLocation: false },
  community_group:    { defaultFeePct: 0,  requiresPhysicalLocation: false },
  sole_proprietor:    { defaultFeePct: 10, requiresPhysicalLocation: false },
  pop_up_temporary:   { defaultFeePct: 5,  requiresPhysicalLocation: false },
  franchise_location: { defaultFeePct: 12, requiresPhysicalLocation: true },
};

// A fee under this is a reduced rate a business gets for its type (nonprofit, religious org, community group,
// pop-up). The owner picks the type, so the rate applies only once Pantopus has verified the business as that type;
// until then it pays the standard rate, or its founding cap (founder rule 2026-10-22).
const REDUCED_FEE_BELOW_PCT = 10;
const REDUCED_FEE_TYPES = new Set(Object.keys(ENTITY_TYPE_CONFIG)
  .filter((type) => ENTITY_TYPE_CONFIG[type].defaultFeePct < REDUCED_FEE_BELOW_PCT));
const FOUNDING_FEE_CAP_PCT = 10;

// The documents that prove 501(c)(3) status; approving one takes a nonprofit's fee to 0%.
const NONPROFIT_EVIDENCE_TYPES = ['ein_verification', 'tax_exempt_letter'];

const VERIFICATION_STATUSES = {
  UNVERIFIED: 'unverified',
  SELF_ATTESTED: 'self_attested',
  DOCUMENT_VERIFIED: 'document_verified',
  GOVERNMENT_VERIFIED: 'government_verified',
};

// The statuses only Pantopus sets: a reviewer approved a document, or a registry check passed. self_attested is
// the owner's own word.
const PANTOPUS_VERIFIED_STATUSES = new Set([
  VERIFICATION_STATUSES.DOCUMENT_VERIFIED,
  VERIFICATION_STATUSES.GOVERNMENT_VERIFIED,
]);

const VERIFICATION_RANK = {
  unverified: 0,
  self_attested: 1,
  document_verified: 2,
  government_verified: 3,
};

const VERIFICATION_MULTIPLIERS = {
  unverified: 0.85,
  self_attested: 1.0,
  document_verified: 1.10,
  government_verified: 1.15,
};

// Founding businesses get a 20% discovery boost (stacks with verification multiplier)
const FOUNDING_BUSINESS_MULTIPLIER = 1.20;

// Legacy static array — kept for backwards compatibility in tests
const PUBLISH_REQUIREMENTS = [
  { key: 'description', label: 'Description (50+ characters)', check: 'description_length' },
  { key: 'categories', label: 'At least one category', check: 'categories_non_empty' },
  { key: 'location', label: 'At least one geocoded location', check: 'geocoded_location' },
];

// Entity types that can substitute service_area for geocoded location
const SERVICE_AREA_LOCATION_TYPES = new Set([
  'home_service', 'nonprofit_501c3', 'religious_org', 'community_group', 'sole_proprietor',
]);

// Entity types where catalog is not required to publish
const CATALOG_OPTIONAL_TYPES = new Set(['pop_up_temporary', 'community_group']);

// Entity types that can use donation-kind items to satisfy catalog requirement
const DONATION_CATALOG_TYPES = new Set(['nonprofit_501c3', 'religious_org']);

/**
 * Get entity-specific publish requirements.
 *
 * @param {string} entityType - Business entity type
 * @returns {Array<{key: string, label: string, check: string}>}
 */
function getPublishRequirements(entityType) {
  const reqs = [
    // Universal requirements
    { key: 'description', label: 'Description (50+ characters)', check: 'description_length' },
    { key: 'categories', label: 'At least one category', check: 'categories_non_empty' },
  ];

  // Location requirement: physical location or service area
  if (SERVICE_AREA_LOCATION_TYPES.has(entityType)) {
    reqs.push({
      key: 'location',
      label: 'At least one geocoded location or defined service area',
      check: 'geocoded_location_or_service_area',
    });
  } else {
    reqs.push({
      key: 'location',
      label: 'At least one geocoded location',
      check: 'geocoded_location',
    });
  }

  // Catalog requirement: entity-type-aware
  if (!CATALOG_OPTIONAL_TYPES.has(entityType)) {
    if (DONATION_CATALOG_TYPES.has(entityType)) {
      reqs.push({
        key: 'catalog',
        label: 'At least one catalog or donation item',
        check: 'catalog_or_donation_item',
      });
    } else {
      reqs.push({
        key: 'catalog',
        label: 'At least one active catalog item',
        check: 'catalog_item',
      });
    }
  }

  // Pop-up: requires at least one future special hours entry
  if (entityType === 'pop_up_temporary') {
    reqs.push({
      key: 'popup_date',
      label: 'At least one upcoming event date (special hours)',
      check: 'future_special_hours',
    });
  }

  return reqs;
}

// Human-readable labels for entity types (used in signals, notifications)
const ENTITY_TYPE_LABELS = {
  for_profit: 'Business',
  home_service: 'Home Service',
  nonprofit_501c3: 'Nonprofit',
  religious_org: 'Religious Organization',
  community_group: 'Community Group',
  sole_proprietor: 'Sole Proprietor',
  pop_up_temporary: 'Pop-up',
  franchise_location: 'Franchise Location',
};

/** Map from user-facing intent to business_location_type DB enum. */
const INTENT_TO_TYPE = {
  CUSTOMER_FACING: 'storefront',
  OFFICE_NOT_PUBLIC: 'office',
  WAREHOUSE: 'warehouse',
  HOME_BASED_PRIVATE: 'home_based_private',
  SERVICE_AREA_ONLY: 'service_area_only',
  MAILING_ONLY: 'mailing_only',
};

/**
 * Places nobody comes to: a private home-based business, one that goes to its customers, a mailing address. Their street
 * and exact point are shown to nobody outside unless the owner chooses to (show_exact_location). The map's functions hold
 * the same list (20261216032000).
 */
const HIDDEN_ADDRESS_TYPES = new Set([INTENT_TO_TYPE.HOME_BASED_PRIVATE, INTENT_TO_TYPE.SERVICE_AREA_ONLY, INTENT_TO_TYPE.MAILING_ONLY]);

/** Only the town or the ZIP was found: its middle is nobody's address, so it is never kept as a location's point. */
const TOWN_GRANULARITY = new Set(['place', 'locality', 'postcode', 'neighborhood', 'district', 'region', 'country']);
/** The point of a geocodeAddress answer, unless it is only a town's. */
const pointOf = (geo) => (geo && !TOWN_GRANULARITY.has(geo.granularity) ? geo : null);

module.exports = {
  pointOf,
  INTENT_TO_TYPE,
  HIDDEN_ADDRESS_TYPES,
  RESERVED_USERNAMES,
  ENTITY_TYPES,
  ENTITY_TYPE_CONFIG,
  ENTITY_TYPE_LABELS,
  REDUCED_FEE_BELOW_PCT,
  REDUCED_FEE_TYPES,
  FOUNDING_FEE_CAP_PCT,
  NONPROFIT_EVIDENCE_TYPES,
  VERIFICATION_STATUSES,
  PANTOPUS_VERIFIED_STATUSES,
  VERIFICATION_RANK,
  VERIFICATION_MULTIPLIERS,
  FOUNDING_BUSINESS_MULTIPLIER,
  PUBLISH_REQUIREMENTS,
  getPublishRequirements,
  SERVICE_AREA_LOCATION_TYPES,
  CATALOG_OPTIONAL_TYPES,
  DONATION_CATALOG_TYPES,
};
