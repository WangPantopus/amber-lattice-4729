const express = require('express');
const { getRolloutFlag } = require('../utils/addressRolloutFlags');
const router = express.Router();
const crypto = require('crypto');
const supabaseAdmin = require('../config/supabaseAdmin');
const addressConfig = require('../config/addressVerification');
const householdClaimConfig = require('../config/householdClaims');
const verifyToken = require('../middleware/verifyToken');
const optionalAuth = require('../middleware/optionalAuth');
const requireAuthority = require('../middleware/requireAuthority');
const { homeOutboundLimiter, homeDocumentFactsLimiter } = require('../middleware/rateLimiter');
const multer = require('multer');
const validate = require('../middleware/validate');
const Joi = require('joi');
const logger = require('../utils/logger');
const { ilikeContains } = require('../utils/escapeIlike');
const { businessesByText } = require('../services/businessDiscovery/textSearch');
const { computeAddressHash, expandAbbreviations } = require('../utils/normalizeAddress');
const homeAuthorityService = require('../services/homeAuthorityService');
const { openToAll } = require('../services/gigSides');
const homeListService = require('../services/homeListService');
const homeCreateService = require('../services/homeCreateService');
const homeInstantClaimService = require('../services/homeInstantClaimService');
const { ensureRegionCoverage } = require('../services/seederProvisioningService');
const homeDetailService = require('../services/homeDetailService');
const homeResidencyService = require('../services/homeResidencyService');
const homeResidencyReviewService = require('../services/homeResidencyReviewService');
const homeInvitationService = require('../services/homeInvitationService');
const homeInvitationDecisions = require('../services/homeInvitationDecisionService');
const homeInvitationSender = require('../services/homeInvitationSenderService');
const { loadChatPeople, chatPersonRow } = require('../services/chatPeople');
const homeAccessSecretService = require('../services/homeAccessSecretService');
const homeRecordService = require('../services/homeRecordService');
const { getRequestSessionScope, requireExpectedSessionScope } = require('../utils/requestSessionScope');
const { stableEtag } = require('../utils/stableEtag');
const {
  checkHomePermission,
  writeAuditLog,
  getActiveOccupancy,
  assertCanMutateTarget,
} = require('../utils/homePermissions');
const { HOME_DOCUMENT_VISIBILITIES, HOME_DOCUMENT_TYPES, homeDocumentVisibilities, serializeHomeDocument } = require('../utils/homeDocumentAccess');
const { createHomeAssetSchema } = require('../utils/homeAssetFields');
const { unpublishedBusinessIds, isUnpublishedBusiness } = require('../utils/visibilityPolicy');
const homeClaimMergeService = require('../services/homeClaimMergeService');
const homeClaimRoutingService = require('../services/homeClaimRoutingService');
const propertySuggestionsService = require('../services/ai/propertySuggestionsService');
const recordVocabulary = require('../services/recordVocabulary');
const propertyIntelligenceService = require('../services/ai/propertyIntelligenceService');
const homeRecords = require('../services/propertyRecords/homeRecord');
const householdFacts = require('../services/householdFacts');
const householdDocuments = require('../services/householdDocuments');
const { MAX_BYTES: DOCUMENT_MAX_BYTES } = require('../services/householdDocuments/pdfText');
const countyLinks = require('../config/countyLinks');
const appealPacket = require('../services/appealPacket');
const { clientSurface } = require('../utils/clientSurface');
const floorPlans = require('../services/propertyRecords/floorPlans');
const addressReviewService = require('../services/addressValidation/addressReviewService');
const { encodeGeohash } = require('../utils/geohash');
const { inHousehold, onlyHousehold } = require('../utils/homeMailAccess');
const { HOME_ISSUE_LIST, HOME_BILL_LIST, HOME_PACKAGE_LIST } = require('../utils/columns');
const { excludeHiddenHomeActivity } = require('../utils/featureFlags');
const {
  pipelineService,
  AddressVerdictStatus,
  addressDecisionEngine,
  googleProvider,
  smartyProvider,
} = require('../services/addressValidation');
const registryUnits = require('../services/propertyRecords/registryUnits');
const addressVerificationObservability = require('../services/addressValidation/addressVerificationObservability');
const { usesGooglePostal } = require('../services/addressValidation/postalAdapter');
const postalRecheckService = require('../services/addressValidation/postalRecheckService');
const { redactStreet, queryKnowsNumber } = require('../utils/addressRedaction');
const { serializeHomeForViewer, serializeOwnerForViewer } = require('../serializers/homeProfileSerializer');
const { displayNameFromUser } = require('../serializers/identitySerializers');
const { withoutAccountPoster } = require('../utils/listingCreatorIdentity');
const { notEndedYet } = require('../utils/homeAccessPolicy');

// Public previews still use this flag-aware personal claim predicate. It does
// not grant shared detail access or expose an owner/occupant identity.
function isPendingOwnershipClaimForReadPath(claim) {
  if (!claim) return false;
  return householdClaimConfig.flags.v2ReadPaths
    ? homeClaimRoutingService.isClaimActiveRecord(claim)
    : homeClaimRoutingService.isLegacyStateActive(claim.state);
}

// A pending residency claim, or a live ownership claim, lets its claimant keep
// finding a Home that is hidden from everyone else. Not a membership credential.
async function hasPendingHomeClaim(homeId, userId) {
  const [residencyClaims, ownershipClaims] = await Promise.all([
    supabaseAdmin.from('HomeResidencyClaim').select('id, status').eq('home_id', homeId).eq('user_id', userId).eq('status', 'pending'),
    supabaseAdmin.from('HomeOwnershipClaim').select('id, state, claim_phase_v2, merged_into_claim_id, expires_at').eq('home_id', homeId).eq('claimant_user_id', userId),
  ]);
  if (residencyClaims.error || ownershipClaims.error) throw new Error('Could not check claim status');
  return (residencyClaims.data || []).length > 0 || (ownershipClaims.data || []).some((claim) =>
    isPendingOwnershipClaimForReadPath(claim) && (!claim.expires_at || new Date(claim.expires_at).getTime() > Date.now()));
}

// Whether a viewer already knows an "Invite only" Home: household access or
// their own onboarding there, its creator, or their pending claim on it.
// Unreadable access throws, so a lookup failure never reveals the Home.
async function viewerKnowsHiddenHome(home, userId) {
  if (home.created_by_user_id === userId) return true;
  const access = await checkHomePermission(home.id, userId);
  if (access.hasAccess || access.verificationRequired) return true;
  return hasPendingHomeClaim(home.id, userId);
}

// ============ VALIDATION SCHEMAS ============

const HOME_TYPES = ['house', 'apartment', 'condo', 'townhouse', 'studio', 'rv', 'mobile_home', 'trailer', 'multi_unit', 'other'];
const VISIBILITY_TYPES = ['private', 'members', 'public_preview'];

const createHomeSchema = Joi.object({
  request_id: Joi.string().uuid().optional(),
  // --- Required location fields ---
  address: Joi.string().min(5).max(255).required(),
  unit_number: Joi.string().max(50).optional().allow('', null),
  address_id: Joi.string().uuid().optional().allow(null),
  city: Joi.string().min(2).max(100).required(),
  state: Joi.string().min(2).max(50).required(),
  zip_code: Joi.string().min(3).max(20).optional(),
  zipcode: Joi.string().min(3).max(20).optional(),
  country: Joi.string().min(2).max(80).optional(),

  // Coordinates — top-level or nested
  latitude: Joi.number().min(-90).max(90).optional(),
  longitude: Joi.number().min(-180).max(180).optional(),
  location: Joi.object({
    latitude: Joi.number().min(-90).max(90).required(),
    longitude: Joi.number().min(-180).max(180).required()
  }).optional(),

  // --- Home profile fields ---
  name: Joi.string().max(120).optional().allow('', null),
  home_type: Joi.string().valid(...HOME_TYPES).optional(),
  bedrooms: Joi.number().integer().min(0).max(99).optional().allow(null),
  bathrooms: Joi.number().min(0).max(99).optional().allow(null),
  sq_ft: Joi.number().integer().min(0).optional().allow(null),
  square_feet: Joi.number().integer().min(0).optional().allow(null), // alias
  lot_sq_ft: Joi.number().integer().min(0).optional().allow(null),
  year_built: Joi.number().integer().min(1600).max(2100).optional().allow(null),
  move_in_date: Joi.string().optional().allow('', null),
  is_owner: Joi.boolean().optional(),
  // "Is this your layout?", answered on the form (services/propertyRecords/floorPlans.js).
  floor_plan_answer: Joi.string().valid('yes', 'no').optional(),
  // "Is this right?" after the county's page was answered (link and confirm): the facts are kept as checked there.
  county_checked: Joi.boolean().optional(),
  // "My home doesn't have a unit number" — clears the MISSING_UNIT refusal
  // only; see the gate in POST / for what it does and does not relax.
  no_unit_attestation: Joi.boolean().optional(),
  role: Joi.string().valid('owner', 'renter', 'household', 'property_manager', 'guest').optional(),
  description: Joi.string().max(2000).optional().allow('', null),
  entry_instructions: Joi.string().max(2000).optional().allow('', null),
  parking_instructions: Joi.string().max(2000).optional().allow('', null),
  visibility: Joi.string().valid(...VISIBILITY_TYPES).optional(),
  amenities: Joi.object().optional(),

  // Optional setup is committed atomically with the Home and its creator.
  access_secrets: Joi.array().max(20).items(Joi.object({
    access_type: Joi.string().valid('wifi', 'door_code', 'gate_code', 'lockbox', 'garage', 'alarm', 'other').required(),
    label: Joi.string().max(200).required(),
    secret_value: Joi.string().max(2048).required(),
    notes: Joi.string().max(4000).allow('', null).optional(),
    visibility: Joi.string().valid(...HOME_DOCUMENT_VISIBILITIES).optional(),
  })).optional(),
  wifi_name: Joi.string().max(200).optional().allow('', null),
  wifi_password: Joi.string().max(200).optional().allow('', null),

  /**
   * The ATTOM bundle that property-suggestions used to answer with; older
   * app builds still send it back. Accepted and ignored: the Home stores the
   * server's own copy for its address.
   */
  attom_property_detail: Joi.object().unknown(true).optional().allow(null),
}).custom((value, helpers) => {
  if (value.role && value.is_owner !== undefined && value.is_owner !== (value.role === 'owner')) {
    return helpers.message({ custom: 'Choose one consistent relationship to this Home.' });
  }

  // Require zip
  if (!value.zip_code && !value.zipcode) {
    return helpers.message({ custom: 'zip_code or zipcode is required' });
  }

  // Require coordinates either in location or in latitude/longitude
  const hasNested = value.location && Number.isFinite(value.location.latitude) && Number.isFinite(value.location.longitude);
  const hasTop = Number.isFinite(value.latitude) && Number.isFinite(value.longitude);
  // A validated address needn't have a point: military mail and some rural routes have none anywhere.
  if (!hasNested && !hasTop && !value.address_id) {
    return helpers.message({ custom: 'latitude and longitude are required (as top-level numbers or nested location object)' });
  }

  return value;
}, 'zip + coords required');

const updateHomeSchema = Joi.object({
  address: Joi.string().min(5).max(255),
  unit_number: Joi.string().max(50).allow('', null),
  city: Joi.string().min(2).max(100),
  state: Joi.string().min(2).max(50),
  zip_code: Joi.string().min(3).max(20),
  country: Joi.string().min(2).max(80),
  location: Joi.object({
    latitude: Joi.number().min(-90).max(90).required(),
    longitude: Joi.number().min(-180).max(180).required()
  }),
  name: Joi.string().max(120).allow('', null),
  home_type: Joi.string().valid(...HOME_TYPES),
  bedrooms: Joi.number().integer().min(0).max(99).allow(null),
  bathrooms: Joi.number().min(0).max(99).allow(null),
  sq_ft: Joi.number().integer().min(0).allow(null),
  lot_sq_ft: Joi.number().integer().min(0).allow(null),
  year_built: Joi.number().integer().min(1600).max(2100).allow(null),
  move_in_date: Joi.string().allow('', null),
  is_owner: Joi.boolean(),
  description: Joi.string().max(2000).allow('', null),
  entry_instructions: Joi.string().max(2000).allow('', null),
  parking_instructions: Joi.string().max(2000).allow('', null),
  visibility: Joi.string().valid(...VISIBILITY_TYPES),
  amenities: Joi.object(),
  // A household's own word on its Home's facts (services/householdFacts.js).
  household_facts: Joi.array().items(Joi.object({
    key: Joi.string().max(40),
    group: Joi.string().max(40),
    action: Joi.string().valid('confirm', 'correct', 'undo').required(),
    value: Joi.alternatives().try(Joi.string().max(200), Joi.number()),
    // A fix sent from "Is this right?" after the county's page (link and confirm).
    via: Joi.string().valid('county_page'),
  }).xor('key', 'group')).min(1).max(40),
}).min(1);

// What a household kept from its own report (services/householdDocuments): a fact key or `system:<key>`, and its value.
const documentFactsSchema = Joi.object({
  kind: Joi.string().valid('inspection', 'appraisal', 'listing', 'document').required(),
  facts: Joi.array().items(Joi.object({
    key: Joi.string().max(40).required(),
    value: Joi.alternatives().try(Joi.string().max(80), Joi.number()).required(),
  })).min(1).max(40).required(),
});

const floorPlanAnswerSchema = Joi.object({
  answer: Joi.string().valid('yes', 'no', 'undo').required(),
});

const recordProblemSchema = Joi.object({
  section: Joi.string().max(40).required(),
  field: Joi.string().max(80).allow(null, ''),
  note: Joi.string().trim().max(500).allow(null, ''),
});

const attachDetachSchema = Joi.object({
  userId: Joi.string().uuid().required()
});

const requestHouseholdFromOwnerSchema = Joi.object({
  requested_identity: Joi.string().valid('owner', 'resident', 'household_member', 'guest').default('owner'),
});

const homeDataSchema = Joi.object({
  type: Joi.string().min(1).max(100).required(),
  data: Joi.object().required()
});

// ============ HELPER FUNCTIONS ============

/**
 * Format location for PostGIS
 */
const formatLocationForDB = (latitude, longitude) => {
  return `POINT(${longitude} ${latitude})`;
};

/**
 * Parse PostGIS point to coordinates
 */
const parsePostGISPoint = require('../utils/parsePostGISPoint');

const ALLOWED_HOME_VERDICT_STATUSES = new Set([
  AddressVerdictStatus.OK,
  AddressVerdictStatus.MIXED_USE,
  // Google postal source only: the person continues, and mail proof still has to pass.
  AddressVerdictStatus.UNIT_NOT_CONFIRMED,
  AddressVerdictStatus.POSTAL_PENDING,
]);
// An address the person just checked needs no second Google call to be saved.
const POSTAL_ANSWER_REUSE_DAYS = 1;
const STEP_UP_ELIGIBLE_HOME_VERDICT_STATUSES = new Set([
  AddressVerdictStatus.MIXED_USE,
  AddressVerdictStatus.LOW_CONFIDENCE,
]);
const STEP_UP_LOW_CONFIDENCE_REASONS = new Set([
  'GEOCODE_GRANULARITY_ROUTE',
  'GEOCODE_GRANULARITY_OTHER',
  'GEOCODE_GRANULARITY_APPROXIMATE',
  'GEOCODE_GRANULARITY_GEOMETRIC_CENTER',
  'GEOCODE_GRANULARITY_RANGE_INTERPOLATED',
  'GEOCODE_GRANULARITY_BLOCK',
]);

function getHomeValidationError(verdict) {
  const status = verdict?.status || AddressVerdictStatus.SERVICE_ERROR;

  if (status === AddressVerdictStatus.MISSING_UNIT) {
    return {
      error: 'A unit or apartment number is required for this address.',
      code: 'ADDRESS_MISSING_UNIT',
      message: 'Please add your unit number and try again.',
    };
  }

  // SCN-04: PO_BOX, MISSING_STREET_NUMBER and UNVERIFIED_STREET_NUMBER had no
  // handler here and fell through to ADDRESS_VALIDATION_UNAVAILABLE — telling
  // the user verification was "temporarily unavailable, try again in a moment"
  // for an address that would never pass, however many times they retried.
  if (status === AddressVerdictStatus.PO_BOX) {
    return {
      error: 'A PO Box cannot be used as a home address.',
      code: 'ADDRESS_PO_BOX',
      message: 'Please enter the street address where you live.',
    };
  }

  if (status === AddressVerdictStatus.MISSING_STREET_NUMBER) {
    return {
      error: 'This address is missing a street number.',
      code: 'ADDRESS_MISSING_STREET_NUMBER',
      message: 'Please include the street number and try again.',
    };
  }

  if (status === AddressVerdictStatus.UNVERIFIED_STREET_NUMBER) {
    return {
      error: 'We could not confirm that street number on this street.',
      code: 'ADDRESS_UNVERIFIED_STREET_NUMBER',
      message: 'Please double-check the street number and try again.',
    };
  }

  if (status === AddressVerdictStatus.MIXED_USE) {
    return {
      error: 'This building has both homes and businesses.',
      code: 'ADDRESS_STEP_UP_REQUIRED',
      message: 'We need to confirm you live here before adding this home.',
    };
  }

  if (status === AddressVerdictStatus.BUSINESS) {
    return {
      error: 'This address appears to be a business or office location, not a home.',
      code: 'ADDRESS_NOT_HOME',
      message: 'Use a residential home address or create a business profile instead.',
    };
  }

  if (status === AddressVerdictStatus.UNDELIVERABLE) {
    return {
      error: 'This address could not be verified as deliverable.',
      code: 'ADDRESS_UNDELIVERABLE',
      message: 'Check the address for typos or use a different address.',
    };
  }

  if (status === AddressVerdictStatus.CONFLICT) {
    return {
      error: 'This address already has an active household on Pantopus.',
      code: 'ADDRESS_CONFLICT',
      message: 'Join or claim the existing home instead of creating a duplicate.',
    };
  }

  if (status === AddressVerdictStatus.LOW_CONFIDENCE) {
    return {
      error: 'This address could not be verified with enough confidence.',
      code: 'ADDRESS_LOW_CONFIDENCE',
      message: 'Use a more precise address or turn on current location and try again.',
    };
  }

  if (status === AddressVerdictStatus.MULTIPLE_MATCHES) {
    return {
      error: 'This address matched multiple locations.',
      code: 'ADDRESS_AMBIGUOUS',
      message: 'Choose a more specific address, including unit information if needed.',
    };
  }

  return {
    error: 'Address verification is temporarily unavailable.',
    code: 'ADDRESS_VALIDATION_UNAVAILABLE',
    message: 'Please try again in a moment.',
  };
}

function valuesEqualNormalized(left, right) {
  return (left || '').toString().trim().toLowerCase() === (right || '').toString().trim().toLowerCase();
}

function matchesCanonicalAddress(canonicalAddress, input) {
  if (!canonicalAddress) return false;

  return (
    valuesEqualNormalized(input.line1, canonicalAddress.address_line1_norm) &&
    valuesEqualNormalized(input.line2 || '', canonicalAddress.address_line2_norm || '') &&
    valuesEqualNormalized(input.city, canonicalAddress.city_norm) &&
    valuesEqualNormalized(input.state, canonicalAddress.state) &&
    valuesEqualNormalized(input.zip, canonicalAddress.postal_code)
  );
}

function isFreshTimestamp(value, maxAgeDays) {
  if (!value) return false;

  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) return false;

  const maxAge = Number.isFinite(Number(maxAgeDays)) && Number(maxAgeDays) > 0
    ? Number(maxAgeDays)
    : 0;
  if (!maxAge) return false;

  const maxAgeMs = maxAge * 24 * 60 * 60 * 1000;
  return (Date.now() - parsed.getTime()) <= maxAgeMs;
}

function buildOutageUnavailableError(hasAddressId) {
  return {
    statusCode: 503,
    body: {
      error: 'Address verification is temporarily unavailable.',
      code: 'ADDRESS_VALIDATION_UNAVAILABLE',
      message: hasAddressId
        ? 'Please go back and re-confirm this address once verification is available again.'
        : 'Please verify your address again once verification is available.',
      fallback_reason: 'provider_unavailable',
    },
  };
}

function buildOutageRevalidationError(message, fallbackReason, extras = {}) {
  return {
    statusCode: 422,
    body: {
      error: 'Address must be revalidated before creating a home.',
      code: 'ADDRESS_REVALIDATION_REQUIRED',
      message,
      fallback_reason: fallbackReason,
      ...extras,
    },
  };
}

function isApprovedLowConfidenceStepUpCase(verdict) {
  if (verdict?.status !== AddressVerdictStatus.LOW_CONFIDENCE) {
    return false;
  }

  const reasons = Array.isArray(verdict?.reasons) ? verdict.reasons : [];
  return reasons.some((reason) => STEP_UP_LOW_CONFIDENCE_REASONS.has(reason));
}

function getCreateHomeStepUpPolicy(verdict) {
  if (!verdict) return null;

  if (
    verdict.status === AddressVerdictStatus.MIXED_USE &&
    getRolloutFlag('enforceMixedUseStepUp')
  ) {
    return {
      policy: 'mixed_use',
      message: 'This address needs mail verification before creating a home.',
    };
  }

  if (
    verdict.status === AddressVerdictStatus.LOW_CONFIDENCE &&
    getRolloutFlag('enforceLowConfidenceStepUp') &&
    isApprovedLowConfidenceStepUpCase(verdict)
  ) {
    return {
      policy: 'low_confidence',
      message: 'This address needs stronger address verification before creating a home.',
    };
  }

  return null;
}

async function findVerifiedAddressStepUp(userId, addressId) {
  if (!userId || !addressId) return null;

  const { data, error } = await supabaseAdmin
    .from('AddressVerificationAttempt')
    .select('id, updated_at, created_at')
    .eq('user_id', userId)
    .eq('address_id', addressId)
    .eq('method', 'mail_code')
    .eq('status', 'verified');

  if (error) {
    throw homeCreateService.failure();
  }

  const attempts = Array.isArray(data) ? data : data ? [data] : [];
  if (attempts.length === 0) return null;

  const freshAttempts = attempts.filter((attempt) => (
    isFreshTimestamp(
      attempt.updated_at || attempt.created_at,
      addressConfig.mailVerification.stepUpMaxAgeDays,
    )
  ));

  if (freshAttempts.length === 0) {
    return null;
  }

  return freshAttempts
    .slice()
    .sort((left, right) => {
      const leftTime = new Date(left.updated_at || left.created_at || 0).getTime();
      const rightTime = new Date(right.updated_at || right.created_at || 0).getTime();
      return rightTime - leftTime;
    })[0];
}

function buildStepUpRequiredError(verdict, addressId, stepUpPolicy) {
  return {
    statusCode: 422,
    body: {
      error: 'Address must complete step-up verification before creating a home.',
      code: 'ADDRESS_STEP_UP_REQUIRED',
      message: stepUpPolicy?.message || 'Complete address verification for this address, then try again.',
      step_up_reason: stepUpPolicy?.policy || 'verification_required',
      step_up_method: 'mail_code',
      address_id: addressId || null,
      verdict_status: verdict?.status || AddressVerdictStatus.SERVICE_ERROR,
      reasons: verdict?.reasons || [],
      next_actions: verdict?.next_actions || [],
    },
  };
}

async function recordCreateHomeOutcomeSafe(outcome) {
  try {
    await addressVerificationObservability.recordCreateHomeOutcome(outcome);
  } catch (error) {
    logger.warn('Failed to record create-home observability event', {
      error: error.message,
      outcome: outcome?.outcome || 'unknown',
      errorCode: outcome?.code || null,
    });
  }
}

function isMultiUnitAddress(addressRecord, homes = []) {
  if (addressRecord) {
    return (
      addressRecord.place_type === 'unit' ||
      addressRecord.place_type === 'building' ||
      addressRecord.building_type === 'multi_unit' ||
      !!addressRecord.missing_secondary_flag
    );
  }

  return homes.some((home) => !!(home.address2 || '').trim());
}

function homeMatchesAddressByFields(home, addressHash, country = 'US') {
  if (!home?.address || !home?.city || !home?.state || !home?.zipcode) return false;

  return computeAddressHash(
    home.address,
    home.address2 || '',
    home.city,
    home.state,
    home.zipcode,
    country,
  ) === addressHash;
}

// A failed lookup must never invite someone to create a duplicate Home.
async function readHomeAddressLookup(query, validateData) {
  const result = await query;
  if (!result || result.error || !validateData(result.data)) {
    throw new Error('HOME_ADDRESS_LOOKUP_UNAVAILABLE');
  }
  return result.data;
}

const lookupId = value => typeof value === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value);
const lookupAddress = row => row === null || (row && lookupId(row.id) && typeof row.address_hash === 'string');
const lookupHomes = rows => Array.isArray(rows) && rows.every(row => row && lookupId(row.id)
  && ['address', 'city', 'state', 'zipcode'].every(key => typeof row[key] === 'string' && row[key].trim()));
const CHECK_ADDRESS_HOME_COLUMNS = 'id, address, address2, city, state, zipcode, country, name, address_id, address_hash, privacy_mask_level, created_by_user_id';

/**
 * Check if user is owner or occupant
 */
// NOTE: All server routes use supabaseAdmin (service_role) exclusively (BUG 7A fix).
// The anon client is not imported — RLS is bypassed server-side, and authorization
// is handled by checkHomePermission() from ../utils/homePermissions.

// ============ ROUTES ============

const checkAddressSchema = Joi.object({
  address_id: Joi.string().uuid().optional().allow(null),
  address: Joi.string().min(5).max(255).required(),
  unit_number: Joi.string().max(50).optional().allow('', null),
  city: Joi.string().min(2).max(100).required(),
  state: Joi.string().min(2).max(50).required(),
  zip_code: Joi.string().min(3).max(20).required(),
  country: Joi.string().min(2).max(80).optional(),
});

const propertySuggestionsSchema = Joi.object({
  address: Joi.string().min(3).max(255).required(),
  unit_number: Joi.string().max(50).optional().allow('', null),
  city: Joi.string().min(2).max(100).required(),
  state: Joi.string().min(2).max(50).required(),
  zip_code: Joi.string().min(3).max(20).required(),
  address_id: Joi.string().uuid().optional().allow(null),
  classification: Joi.object({
    google_place_types: Joi.array().items(Joi.string()).optional(),
    parcel_type: Joi.string().optional(),
    building_type: Joi.string().optional(),
  }).optional(),
});

/**
 * POST /api/homes/property-suggestions[?lookup=background|check]
 * Tiered hints for Add Home step 2: ATTOM → heuristics → optional LLM (PROPERTY_SUGGESTIONS_LLM=1).
 * Answers with the basics only. The county record stays on the server for the
 * new Home, where only its verified owners see it (GET /:id/property-details).
 * Without `lookup` (app builds before November 2026) a validated address waits
 * for ATTOM. `background` answers from the database at once and looks a
 * missing record up meanwhile (`attom_lookup: 'pending'`); `check`, Add Home's
 * follow-up, waits for that lookup and never asks ATTOM, so it isn't counted
 * against the outbound limit. `vocabulary=2`: services/recordVocabulary.js.
 */
const PROPERTY_LOOKUPS = new Set(['background', 'check']);
router.post('/property-suggestions', verifyToken,
  (req, res, next) => (req.query.lookup === 'check' ? next() : homeOutboundLimiter(req, res, next)),
  validate(propertySuggestionsSchema), async (req, res) => {
  try {
    const lookup = PROPERTY_LOOKUPS.has(req.query.lookup) ? req.query.lookup : 'wait';
    const wanted = recordVocabulary.wantsRecordVocabulary(req);
    const result = await propertySuggestionsService.getPropertySuggestions(req.body, supabaseAdmin, {
      lookup, floorPlans: wanted, sharedFacts: wanted, aiFor: req.user.id,
    });
    res.json(recordVocabulary.suggestions(result, wanted));
  } catch (err) {
    logger.error('property-suggestions error', { error: err.message });
    res.status(500).json({ error: 'Failed to load property suggestions' });
  }
});

/**
 * POST /api/homes/check-address
 * Check if an address already exists and whether it has verified members.
 * Returns status only — never reveals member identities, counts, or roles.
 * An "Invite only" Home answers HOME_FOUND_PRIVATE, without its id or address,
 * to anyone who doesn't already know it.
 */
router.post('/check-address', verifyToken, validate(checkAddressSchema), async (req, res) => {
  res.set('Cache-Control', 'private, no-store');
  try {
    const { address_id, address, unit_number, city, state, zip_code, country } = req.body;
    const countryVal = country || 'US';
    const requestedAddressHash = computeAddressHash(address, unit_number, city, state, zip_code, countryVal);

    let existingAddress = null;
    let addressHash = requestedAddressHash;

    if (address_id) {
      const data = await readHomeAddressLookup(supabaseAdmin
        .from('HomeAddress')
        .select('id, address_hash, place_type, building_type, missing_secondary_flag')
        .eq('id', address_id)
        .maybeSingle(), lookupAddress);
      existingAddress = data || null;
      addressHash = existingAddress?.address_hash || requestedAddressHash;
    }

    if (!existingAddress) {
      const data = await readHomeAddressLookup(supabaseAdmin
        .from('HomeAddress')
        .select('id, address_hash, place_type, building_type, missing_secondary_flag')
        .eq('address_hash', addressHash)
        .maybeSingle(), lookupAddress);
      existingAddress = data || null;
    }

    const matchedHomeMap = new Map();
    const rememberHomes = (homes = []) => {
      for (const home of homes) {
        if (home?.id) matchedHomeMap.set(home.id, home);
      }
    };

    if (existingAddress?.id) {
      const homesByAddressId = await readHomeAddressLookup(supabaseAdmin
        .from('Home')
        .select(CHECK_ADDRESS_HOME_COLUMNS)
        .eq('address_id', existingAddress.id)
        .eq('home_status', 'active')
        .limit(20), lookupHomes);
      rememberHomes(homesByAddressId || []);
    }

    // Search homes by canonical hash
    const homesByHash = await readHomeAddressLookup(supabaseAdmin
      .from('Home')
      .select(CHECK_ADDRESS_HOME_COLUMNS)
      .eq('address_hash', addressHash)
      .eq('home_status', 'active')
      .limit(20), lookupHomes);
    rememberHomes(homesByHash || []);

    // Also search by the original user-input hash when it differs from the
    // canonical (Google-normalized) hash.  Homes created before the address-
    // validation pipeline was added may have been hashed from raw user input.
    if (requestedAddressHash !== addressHash) {
      const homesByRequestedHash = await readHomeAddressLookup(supabaseAdmin
        .from('Home')
        .select(CHECK_ADDRESS_HOME_COLUMNS)
        .eq('address_hash', requestedAddressHash)
        .eq('home_status', 'active')
        .limit(20), lookupHomes);
      rememberHomes(homesByRequestedHash || []);
    }

    if (matchedHomeMap.size === 0) {
      const nearbyHomes = await readHomeAddressLookup(supabaseAdmin
        .from('Home')
        .select(CHECK_ADDRESS_HOME_COLUMNS)
        .eq('zipcode', zip_code.trim())
        .eq('home_status', 'active')
        .limit(100), lookupHomes);

      const normalizedMatches = (nearbyHomes || []).filter((home) =>
        homeMatchesAddressByFields(home, addressHash, countryVal) ||
        homeMatchesAddressByFields(home, requestedAddressHash, countryVal)
      );
      rememberHomes(normalizedMatches);
    }

    const foundHomes = Array.from(matchedHomeMap.values());

    if (foundHomes.length === 0) {
      return res.json({
        status: 'HOME_NOT_FOUND',
        is_multi_unit: isMultiUnitAddress(existingAddress),
      });
    }

    // "Invite only — completely hidden": someone who doesn't already know the
    // Home learns only that a private Home is registered here (so they still
    // can't create a duplicate), never which Home or whether anyone lives there.
    const matchedHomes = [];
    for (const home of foundHomes) {
      if (home.privacy_mask_level !== 'invite_only_discovery' || await viewerKnowsHiddenHome(home, req.user.id)) {
        matchedHomes.push(home);
      }
    }
    if (matchedHomes.length === 0) {
      return res.json({ status: 'HOME_FOUND_PRIVATE', is_multi_unit: isMultiUnitAddress(existingAddress) });
    }

    // Check if any of these homes have active occupants
    const homeIds = matchedHomes.map(h => h.id);
    const activeOccupancies = await readHomeAddressLookup(supabaseAdmin
      .from('HomeOccupancy')
      .select('home_id')
      .in('home_id', homeIds)
      .eq('is_active', true)
      .limit(1), rows => Array.isArray(rows) && rows.every(row => row && lookupId(row.home_id)));

    const isClaimed = activeOccupancies && activeOccupancies.length > 0;
    const firstHome = matchedHomes[0];
    const formattedAddress = [
      firstHome.address,
      firstHome.address2,
      firstHome.city,
      firstHome.state,
      firstHome.zipcode,
    ].filter(Boolean).join(', ');

    res.json({
      status: isClaimed ? 'HOME_FOUND_CLAIMED' : 'HOME_FOUND_UNCLAIMED',
      home_id: firstHome.id,
      is_multi_unit: isMultiUnitAddress(existingAddress, matchedHomes),
      formatted_address: formattedAddress,
      residency_address: { line1: firstHome.address, line2: firstHome.address2 || '',
        city: firstHome.city, state: firstHome.state, postal_code: firstHome.zipcode, country: firstHome.country ?? 'US' },
    });
  } catch (err) {
    logger.error('Address check unavailable', { errorCode: 'HOME_ADDRESS_LOOKUP_UNAVAILABLE' });
    res.status(503).json({
      error: 'Could not check this Home. Please try again.',
      code: 'HOME_ADDRESS_LOOKUP_UNAVAILABLE',
      retryable: true,
    });
  }
});

/**
 * POST /api/homes
 * Create a new home
 */
async function prepareHomeCreate(req, { selectAddress = false } = {}) {
    const {
      address, unit_number, address_id: requestedAddressId, city, state, zip_code, zipcode, country,
      latitude, longitude, location,
      name, home_type, bedrooms, bathrooms, sq_ft, square_feet, lot_sq_ft,
      year_built, move_in_date, role,
      description, entry_instructions, parking_instructions,
      visibility, amenities,
    } = req.body;
    const userId = req.user.id;
    const is_owner = role === 'owner' || (!role && req.body.is_owner === true);


    let normalizedZip = (zip_code || zipcode || '').toString();

    const clientCoords = location
      ? { latitude: location.latitude, longitude: location.longitude }
      : { latitude, longitude };

    const countryVal = country || 'US';

    // Individual clients must confirm their address first. The server's unit
    // tools select each address through the same live/cached validation below.
    if (getRolloutFlag('requireAddressIdForHomeCreate') && !requestedAddressId && !selectAddress) {
      await recordCreateHomeOutcomeSafe({
        address_id: null,
        outcome: 'blocked',
        code: 'ADDRESS_VALIDATION_REQUIRED',
        status_code: 422,
        validation_path: 'address_id_required',
        message: 'Address must be validated before creating a home.',
      });
      throw homeCreateService.refusal(422, {
        error: 'Address must be validated before creating a home.',
        code: 'ADDRESS_VALIDATION_REQUIRED',
        message: 'Validate the address first, then try creating the home again.',
      });
    }

    let canonicalAddress = null;
    if (requestedAddressId) {
      const { data, error } = await supabaseAdmin
        .from('HomeAddress')
        .select('*')
        .eq('id', requestedAddressId)
        .maybeSingle();
      if (error) throw homeCreateService.failure();
      canonicalAddress = data || null;

      if (!canonicalAddress) {
        await recordCreateHomeOutcomeSafe({
          address_id: requestedAddressId,
          outcome: 'blocked',
          code: 'ADDRESS_VALIDATION_REQUIRED',
          status_code: 422,
          validation_path: 'requested_address_id',
          message: 'Address must be revalidated before creating a home.',
        });
        throw homeCreateService.refusal(422, {
          error: 'Address must be revalidated before creating a home.',
          code: 'ADDRESS_VALIDATION_REQUIRED',
        });
      }
    }

    const googlePostal = usesGooglePostal();
    const canRunLiveValidation = googleProvider.isAvailable() && (googlePostal || smartyProvider.isAvailable());
    let addressVerdict = null;
    let createHomeValidationPath = canRunLiveValidation ? 'live_provider' : 'provider_unavailable';
    const requestAddressInput = {
      line1: address,
      line2: unit_number || '',
      city,
      state,
      zip: normalizedZip,
    };
    const classifyStoredAddress = async (storedAddress, includeHousehold) => addressDecisionEngine.classify({
      ...pipelineService.buildStoredDecisionInputs(storedAddress),
      use_provider_place_for_business: getRolloutFlag('enforcePlaceProviderBusiness'),
      use_provider_unit_intelligence: registryUnits.usesProviderUnits(storedAddress),
      use_provider_parcel_for_classification: getRolloutFlag('enforceParcelProviderClassification'),
      provider_parcel_max_age_days: addressConfig.parcelIntel.cacheDays,
      household: includeHousehold
        ? await pipelineService.lookupExistingHouseholdByHash(storedAddress.address_hash)
        : null,
    });

    if (
      googlePostal
      && canonicalAddress?.validation_vendor === 'google'
      && canonicalAddress.validation_raw_response?.postal_state !== 'pending'
      && isFreshTimestamp(canonicalAddress.last_validated_at, POSTAL_ANSWER_REUSE_DAYS)
      && matchesCanonicalAddress(canonicalAddress, requestAddressInput)
    ) {
      createHomeValidationPath = 'stored_postal_answer';
      addressVerdict = await classifyStoredAddress(canonicalAddress, !selectAddress);
    } else if (canRunLiveValidation) {
      const validationResult = await pipelineService.runValidationPipeline({
        line1: address,
        line2: unit_number || undefined,
        city,
        state,
        zip: normalizedZip,
        country: countryVal,
      }, {
        auditContext: { trigger: 'create_home' },
        // Bulk tools keep existing units; the locked SQL duplicate check returns
        // their identity without altering the household or granting access.
        ...(selectAddress ? { includeHousehold: false } : {}),
      });

      addressVerdict = validationResult.verdict;
      canonicalAddress = validationResult.canonical_address || (googlePostal ? canonicalAddress : null);

      // Google can't be reached: finish unverified on the address the person gave (decision D1a).
      if (addressVerdict.status === AddressVerdictStatus.SERVICE_ERROR && postalRecheckService.outageFinishEnabled()) {
        const pendingAddress = canonicalAddress || await postalRecheckService.savePendingAddress({
          line1: address,
          line2: unit_number || undefined,
          city,
          state,
          zip: normalizedZip,
        });
        if (pendingAddress) {
          canonicalAddress = pendingAddress;
          const fresh = pendingAddress.last_validated_at
            && isFreshTimestamp(pendingAddress.last_validated_at, addressConfig.outageFallback.maxValidationAgeDays);
          addressVerdict = fresh && pendingAddress.validation_raw_response?.postal_state !== 'pending'
            ? await classifyStoredAddress(pendingAddress, !selectAddress)
            : postalRecheckService.pendingVerdict(pendingAddress);
          createHomeValidationPath = 'outage_finish_unverified';
        }
      }

      if (requestedAddressId && validationResult.address_id && requestedAddressId !== validationResult.address_id) {
        await recordCreateHomeOutcomeSafe({
          address_id: requestedAddressId,
          outcome: 'blocked',
          verdict_status: validationResult.verdict.status,
          reasons: validationResult.verdict.reasons || [],
          code: 'ADDRESS_VALIDATION_MISMATCH',
          status_code: 422,
          validation_path: createHomeValidationPath,
          message: 'Address changed after validation. Please confirm the address again.',
        });
        throw homeCreateService.refusal(422, {
          error: 'Address changed after validation. Please confirm the address again.',
          code: 'ADDRESS_VALIDATION_MISMATCH',
          verdict_status: validationResult.verdict.status,
        });
      }
    } else if (addressConfig.outageFallback.enabled) {
      createHomeValidationPath = 'outage_cached_validation';
      if (!requestedAddressId) {
        const outageError = buildOutageUnavailableError(false);
        await recordCreateHomeOutcomeSafe({
          address_id: null,
          outcome: 'blocked',
          code: outageError.body.code,
          status_code: outageError.statusCode,
          validation_path: createHomeValidationPath,
          fallback_reason: outageError.body.fallback_reason,
          message: outageError.body.message,
        });
        throw homeCreateService.refusal(outageError.statusCode, outageError.body);
      }

      if (!matchesCanonicalAddress(canonicalAddress, requestAddressInput)) {
        const mismatchError = buildOutageRevalidationError(
          'This request no longer matches the validated address. Please revalidate once address verification is available again.',
          'canonical_mismatch',
        );
        await recordCreateHomeOutcomeSafe({
          address_id: requestedAddressId,
          outcome: 'blocked',
          code: mismatchError.body.code,
          status_code: mismatchError.statusCode,
          validation_path: createHomeValidationPath,
          fallback_reason: mismatchError.body.fallback_reason,
          message: mismatchError.body.message,
        });
        throw homeCreateService.refusal(mismatchError.statusCode, mismatchError.body);
      }

      if (!(canonicalAddress?.last_validated_at && canonicalAddress?.validation_raw_response)) {
        const missingValidationError = buildOutageRevalidationError(
          'Cached address verification is unavailable for this address. Please revalidate once verification is available again.',
          'missing_cached_validation',
        );
        await recordCreateHomeOutcomeSafe({
          address_id: requestedAddressId,
          outcome: 'blocked',
          code: missingValidationError.body.code,
          status_code: missingValidationError.statusCode,
          validation_path: createHomeValidationPath,
          fallback_reason: missingValidationError.body.fallback_reason,
          message: missingValidationError.body.message,
        });
        throw homeCreateService.refusal(missingValidationError.statusCode, missingValidationError.body);
      }

      if (!isFreshTimestamp(canonicalAddress.last_validated_at, addressConfig.outageFallback.maxValidationAgeDays)) {
        const staleValidationError = buildOutageRevalidationError(
          'Cached address verification is too old to reuse. Please revalidate once verification is available again.',
          'stale_cached_validation',
        );
        await recordCreateHomeOutcomeSafe({
          address_id: requestedAddressId,
          outcome: 'blocked',
          code: staleValidationError.body.code,
          status_code: staleValidationError.statusCode,
          validation_path: createHomeValidationPath,
          fallback_reason: staleValidationError.body.fallback_reason,
          message: staleValidationError.body.message,
        });
        throw homeCreateService.refusal(staleValidationError.statusCode, staleValidationError.body);
      }

      const storedInputs = pipelineService.buildStoredDecisionInputs(canonicalAddress);
      addressVerdict = addressDecisionEngine.classify({
        ...storedInputs,
        use_provider_place_for_business: getRolloutFlag('enforcePlaceProviderBusiness'),
        use_provider_unit_intelligence: registryUnits.usesProviderUnits(canonicalAddress),
        use_provider_parcel_for_classification: getRolloutFlag('enforceParcelProviderClassification'),
        provider_parcel_max_age_days: addressConfig.parcelIntel.cacheDays,
      });

      const fallbackConfidence = Number(addressVerdict?.confidence);
      const isSafeCachedAllow =
        addressVerdict?.status === AddressVerdictStatus.OK &&
        Number.isFinite(fallbackConfidence) &&
        fallbackConfidence >= addressConfig.outageFallback.minConfidence;

      if (!isSafeCachedAllow) {
        const unsafeFallbackError = buildOutageRevalidationError(
          'Cached address verification is not strong enough to reuse while verification is unavailable.',
          'unsafe_cached_validation',
          {
            verdict_status: addressVerdict?.status || AddressVerdictStatus.SERVICE_ERROR,
            reasons: addressVerdict?.reasons || [],
          },
        );
        await recordCreateHomeOutcomeSafe({
          address_id: requestedAddressId,
          outcome: 'blocked',
          verdict_status: addressVerdict?.status || AddressVerdictStatus.SERVICE_ERROR,
          reasons: addressVerdict?.reasons || [],
          code: unsafeFallbackError.body.code,
          status_code: unsafeFallbackError.statusCode,
          validation_path: createHomeValidationPath,
          fallback_reason: unsafeFallbackError.body.fallback_reason,
          message: unsafeFallbackError.body.message,
        });
        throw homeCreateService.refusal(unsafeFallbackError.statusCode, unsafeFallbackError.body);
      }

      logger.warn('Address providers unavailable; allowing createHome from safe cached canonical validation', {
        userId,
        addressId: requestedAddressId,
        verdictStatus: addressVerdict.status,
        confidence: addressVerdict.confidence,
      });
    } else if (canonicalAddress?.last_validated_at && canonicalAddress?.validation_raw_response) {
      createHomeValidationPath = 'stored_canonical_validation';
      const storedInputs = pipelineService.buildStoredDecisionInputs(canonicalAddress);
      addressVerdict = addressDecisionEngine.classify({
        ...storedInputs,
        use_provider_place_for_business: getRolloutFlag('enforcePlaceProviderBusiness'),
        use_provider_unit_intelligence: getRolloutFlag('enableSecondaryProvider'),
        use_provider_parcel_for_classification: getRolloutFlag('enforceParcelProviderClassification'),
        provider_parcel_max_age_days: addressConfig.parcelIntel.cacheDays,
      });
    } else if (
      requestedAddressId &&
      canonicalAddress &&
      matchesCanonicalAddress(canonicalAddress, requestAddressInput)
    ) {
      createHomeValidationPath = 'canonical_confirmed_without_revalidation';
      logger.warn('Address providers unavailable; allowing createHome from previously confirmed canonical address', {
        userId,
        addressId: requestedAddressId,
      });
    } else {
      const outageError = buildOutageUnavailableError(!!requestedAddressId);
      await recordCreateHomeOutcomeSafe({
        address_id: requestedAddressId || null,
        outcome: 'blocked',
        code: outageError.body.code,
        status_code: outageError.statusCode,
        validation_path: createHomeValidationPath,
        fallback_reason: outageError.body.fallback_reason,
        message: outageError.body.message,
      });
      throw homeCreateService.refusal(outageError.statusCode, outageError.body);
    }

    const stepUpPolicy = getCreateHomeStepUpPolicy(addressVerdict);
    let verifiedCreateStepUp = null;
    if (stepUpPolicy) {
      const canonicalAddressId = canonicalAddress?.id || requestedAddressId || null;
      const verifiedStepUp = await findVerifiedAddressStepUp(userId, canonicalAddressId);
      verifiedCreateStepUp = verifiedStepUp;

      if (!verifiedStepUp) {
        const gateError = buildStepUpRequiredError(addressVerdict, canonicalAddressId, stepUpPolicy);
        await recordCreateHomeOutcomeSafe({
          address_id: canonicalAddressId,
          outcome: 'blocked',
          verdict_status: addressVerdict?.status || AddressVerdictStatus.SERVICE_ERROR,
          reasons: addressVerdict?.reasons || [],
          code: gateError.body.code,
          status_code: gateError.statusCode,
          validation_path: createHomeValidationPath,
          step_up_reason: gateError.body.step_up_reason,
          message: gateError.body.message,
        });
        throw homeCreateService.refusal(gateError.statusCode, gateError.body);
      }

      logger.info('Allowing createHome after completed address step-up verification', {
        userId,
        addressId: canonicalAddressId,
        verificationAttemptId: verifiedStepUp.id,
        verdictStatus: addressVerdict.status,
        stepUpPolicy: stepUpPolicy.policy,
      });
    }

    const allowCreateAfterStepUp = !!(
      stepUpPolicy
      && STEP_UP_ELIGIBLE_HOME_VERDICT_STATUSES.has(addressVerdict?.status)
    );

    // SCN-10: MISSING_UNIT fires when USPS expects a secondary the submitted
    // address lacks — which is also what a basement, rear, ADU or split-duplex
    // address looks like, since USPS does not list those units. Those residents
    // had no way out: the wizard asked for a unit, accepted one, and asked
    // again. An explicit attestation ("my home doesn't have a unit number")
    // clears exactly this rung and nothing else — deliverability, BUSINESS,
    // CONFLICT and the rest still refuse — and it only relaxes address
    // granularity, not residency: mail verification and household conflict
    // still gate everything the address unlocks. The attestation is recorded
    // in the create outcome so review can find serial attesters.
    const allowCreateWithNoUnitAttestation = !!(
      req.body.no_unit_attestation === true
      && addressVerdict?.status === AddressVerdictStatus.MISSING_UNIT
    );

    if (
      addressVerdict &&
      !allowCreateAfterStepUp &&
      !allowCreateWithNoUnitAttestation &&
      !ALLOWED_HOME_VERDICT_STATUSES.has(addressVerdict.status)
    ) {
      const problem = getHomeValidationError(addressVerdict);
      const statusCode =
        addressVerdict.status === AddressVerdictStatus.SERVICE_ERROR
          ? 503
          : addressVerdict.status === AddressVerdictStatus.CONFLICT
            ? 409
            : 422;
      await recordCreateHomeOutcomeSafe({
        address_id: canonicalAddress?.id || requestedAddressId || null,
        outcome: 'blocked',
        verdict_status: addressVerdict.status,
        reasons: addressVerdict.reasons || [],
        code: problem.code,
        status_code: statusCode,
        validation_path: createHomeValidationPath,
        message: problem.message,
      });

      throw homeCreateService.refusal(statusCode, {
        ...problem,
        verdict_status: addressVerdict.status,
        reasons: addressVerdict.reasons || [],
      });
    }

    // Failed canonical persistence cannot authorize an unbound Home.
    if (!canonicalAddress?.id) throw homeCreateService.failure();

    const normalizedLine1 = canonicalAddress?.address_line1_norm || address;
    const normalizedLine2 = canonicalAddress?.address_line2_norm ?? (unit_number || null);
    const normalizedCity = canonicalAddress?.city_norm || city;
    const normalizedState = canonicalAddress?.state || state;
    normalizedZip = canonicalAddress?.postal_code || normalizedZip;

    const coords = (canonicalAddress &&
      Number.isFinite(canonicalAddress.geocode_lat) &&
      Number.isFinite(canonicalAddress.geocode_lng))
      ? { latitude: canonicalAddress.geocode_lat, longitude: canonicalAddress.geocode_lng }
      : clientCoords;

    const { computeAddressHash } = require('../utils/normalizeAddress');
    const addressHash = canonicalAddress?.address_hash ||
      computeAddressHash(normalizedLine1, normalizedLine2 || '', normalizedCity, normalizedState, normalizedZip, countryVal);

    // Guest cannot create a canonical home — they must attach to an existing one
    if (role === 'guest') {
      await recordCreateHomeOutcomeSafe({
        address_id: canonicalAddress?.id || requestedAddressId || null,
        outcome: 'blocked',
        verdict_status: addressVerdict?.status || null,
        reasons: addressVerdict?.reasons || [],
        code: 'GUEST_CANNOT_CREATE_HOME',
        status_code: 400,
        validation_path: createHomeValidationPath,
        message: 'Guests cannot create a new home. Ask a resident, owner, or property manager to set it up first, or choose a different role.',
      });
      throw homeCreateService.refusal(400, {
        error: 'Guests cannot create a new home. Ask a resident, owner, or property manager to set it up first, or choose a different role.',
        code: 'GUEST_CANNOT_CREATE_HOME',
      });
    }

    // A verified owner reads this record as the county's, so it is the
    // server's own lookup for this address, never the copy the app sends.
    const countyRecord = await homeRecords.forAddress({
      line1: normalizedLine1, unit: normalizedLine2, city: normalizedCity, state: normalizedState, zip: normalizedZip,
    }).catch(() => null);
    const attomPropertyDetail = countyRecord ? null : await propertyIntelligenceService.getAddressAttomPropertyDetail(canonicalAddress.id);
    // The building's own floor-plan sheet, the same way: the server's lookup, after the county's record.
    const floorPlan = householdFacts.usableFloorPlan(await floorPlans.forAddress({
      line1: normalizedLine1, unit: normalizedLine2, city: normalizedCity, state: normalizedState, zip: normalizedZip,
    }), countyRecord?.whole);

    const homeData = {
      address: normalizedLine1,
      address2: normalizedLine2,
      city: normalizedCity,
      state: normalizedState,
      zipcode: normalizedZip,
      country: countryVal,
      address_hash: addressHash,
      address_id: canonicalAddress?.id || requestedAddressId || null,
      // owner_id is NEVER set from the request. checkHomePermission treats
      // Home.owner_id === userId as full ownership - every permission, plus
      // 'ownership.manage', which is what reviews ownership claims - so
      // setting it here from a self-asserted boolean handed the caller
      // verified-owner powers (including approving their own claim) at any
      // address they typed, before any deed was ever uploaded. The pointer is
      // written by the two claim-approval paths (routes/admin.js,
      // routes/homeOwnership.js review) when owner_status becomes 'verified',
      // which is what spec §7.1 ("prevents instant unverified ownership")
      // requires. Until then the creator holds the pending_doc occupancy
      // created below, exactly like a renter-creator holds provisional access.
      owner_id: null,
      name: name || null,
      home_type: home_type || 'house',
      bedrooms: bedrooms != null ? bedrooms : null,
      bathrooms: bathrooms != null ? bathrooms : null,
      sq_ft: (sq_ft != null ? sq_ft : square_feet != null ? square_feet : null),
      lot_sq_ft: lot_sq_ft != null ? lot_sq_ft : null,
      year_built: year_built != null ? year_built : null,
      move_in_date: move_in_date || null,
      is_owner: is_owner != null ? is_owner : false,
      description: description || null,
      entry_instructions: entry_instructions || null,
      parking_instructions: parking_instructions || null,
      visibility: visibility || 'private',
      amenities: amenities || {},
      // Ownership identity columns
      created_by_user_id: userId,
      tenure_mode: is_owner ? 'owner_occupied' : (role === 'renter' ? 'rental' : 'unknown'),
      security_state: 'normal',
      owner_claim_policy: 'open',
      member_attach_policy: 'open_invite',
      privacy_mask_level: 'normal',
      ownership_state: is_owner ? 'claim_pending' : 'unclaimed',
      ...(attomPropertyDetail ? { niche_data: { attom_property_detail: attomPropertyDetail } } : {}),
      ...(countyRecord?.whole ? { niche_data: { property_record: countyRecord.whole } } : {}),
    };
    // Who and when for what the form sent, beside the record. Beside ATTOM's copy, the form's prefill can't be told from an entry.
    // A person who checked year built, size, bedrooms and baths on the county's page (link and confirm) speaks for those four even there.
    // At an address with several homes on record, what all of them agree on is the record the form is set beside, never kept.
    const checked = countyLinks.enabled() && !countyRecord?.copy && req.body.county_checked === true;
    const addedFacts = attomPropertyDetail && !checked ? null
      : householdFacts.fromAddHome({ values: homeData, copy: countyRecord?.copy || countyRecord?.shared, actorId: userId, floorPlan, checked, onlyChecked: Boolean(attomPropertyDetail) });
    if (addedFacts) homeData.niche_data = { ...homeData.niche_data, household_facts: addedFacts };
    if (floorPlan) homeData.niche_data = { ...homeData.niche_data, floor_plan: floorPlan };
    if (floorPlan?.match === 'exact' && req.body.floor_plan_answer) {
      homeData.niche_data.floor_plan_answer = householdFacts.layoutAnswer({ answer: req.body.floor_plan_answer, floorPlan, actorId: userId, via: 'add_home', verified: false });
    }

    // Add location if provided.
    //
    // Provenance is decided by where the coordinates actually came from, not
    // by what the request claims. This used to stamp geocode_mode 'verified'
    // (with a body-controlled provider and accuracy) even when `coords` fell
    // back to the client's own latitude/longitude — and because
    // shouldBlockCoordinateOverwrite protects 'verified' rows from later
    // correction, the fake stamp locked the self-asserted pin in. A
    // client-supplied pin is 'user_asserted', exactly as PATCH records it,
    // and the reverse-geocode job (Home.coordinate_validation, migration 191)
    // is the backstop that checks it against the address.
    const coordsAreCanonical = !!(canonicalAddress
      && Number.isFinite(canonicalAddress.geocode_lat)
      && Number.isFinite(canonicalAddress.geocode_lng)
      && createHomeValidationPath !== 'outage_finish_unverified');
    if (coords && Number.isFinite(coords.latitude) && Number.isFinite(coords.longitude)) {
      homeData.location = formatLocationForDB(coords.latitude, coords.longitude);
      homeData.map_center_lat = coords.latitude;
      homeData.map_center_lng = coords.longitude;
      const registryPoint = coordsAreCanonical && canonicalAddress.geocode_provider === 'pantopus_registry';
      homeData.geocode_provider = registryPoint ? 'pantopus_registry' : coordsAreCanonical ? 'google_validation' : 'client';
      homeData.geocode_mode = coordsAreCanonical ? 'verified' : 'user_asserted';
      homeData.geocode_accuracy = registryPoint ? canonicalAddress.geocode_accuracy : coordsAreCanonical ? 'rooftop' : null;
      homeData.geocode_place_id = coordsAreCanonical ? (canonicalAddress.geocode_place_id || null) : null;
      homeData.geocode_source_flow = 'home_onboarding';
      homeData.geocode_created_at = new Date().toISOString();
    }

    return { home: homeData, canonicalAddress,
      stepUp: verifiedCreateStepUp ? { id: verifiedCreateStepUp.id, max_age_days: addressConfig.mailVerification.stepUpMaxAgeDays } : null,
      audit: { verdict_status: addressVerdict?.status || null,
        reasons: [...(addressVerdict?.reasons || []), ...(allowCreateWithNoUnitAttestation ? ['no_unit_attestation'] : [])],
        validation_path: createHomeValidationPath, step_up_reason: stepUpPolicy?.policy || null },
      // The county record's storage couldn't be read: the new Home gets its copy once storage answers.
      recordPending: countyRecord?.lookup === 'pending',
    };
}

// The existing unit tools create ordinary private Home setup requests. Every
// unit goes through the same address validation and durable creation command.
const bulkUnitIdentity = {
  request_id: Joi.string().uuid().lowercase().required(),
  expected_actor_id: Joi.string().uuid().lowercase().required(),
};
const importUnitSchema = Joi.object({ ...bulkUnitIdentity,
  units: Joi.array().min(1).max(50).items(Joi.object({ label: Joi.string().trim().min(1).max(50).required() })).required(),
});
const generateUnitSchema = Joi.object({ ...bulkUnitIdentity,
  prefix: Joi.string().min(1).max(30).required(),
  start: Joi.number().integer().min(0).max(9999).required(),
  end: Joi.number().integer().min(Joi.ref('start')).max(9999).required(),
}).custom((value, helpers) => value.end - value.start >= 50 || !value.prefix.trim() ? helpers.error('any.invalid') : value);
function bulkUnitRequestId(batchId, index) {
  if (index === 0) return batchId;
  const bytes = crypto.createHash('sha256').update(`home-unit:${batchId}:${index}`).digest().subarray(0, 16);
  bytes[6] = (bytes[6] & 15) | 64; bytes[8] = (bytes[8] & 63) | 128;
  const hex = bytes.toString('hex');
  return `${hex.slice(0,8)}-${hex.slice(8,12)}-${hex.slice(12,16)}-${hex.slice(16,20)}-${hex.slice(20)}`;
}
async function createUnitBatch(req, res) {
  res.set('Cache-Control', 'private, no-store');
  if (req.body.expected_actor_id !== req.user.id) return res.status(409).json({ error: 'Your account changed. Reopen the property before creating units.' });
  const labels = req.body.units ? req.body.units.map(unit => unit.label)
    : Array.from({ length: req.body.end - req.body.start + 1 }, (_, index) => `${req.body.prefix}${req.body.start + index}`.trim());
  if (new Set(labels.map(label => label.toLowerCase())).size !== labels.length) return res.status(400).json({ error: 'Each unit label must be distinct.' });
  const results = [], parentId = req.params.homeId, actorId = req.user.id, batchId = req.body.request_id;
  const reply = (state) => res.status(state === 'pending' ? 202 : 200).json({ state, request_id: batchId, actor_id: actorId,
    home_id: parentId, results, total: labels.length, requires_verification: true });
  try {
    const { data: parent, error: parentError } = await supabaseAdmin.from('Home')
      .select('id,address,address2,address_id,city,state,zipcode,country,home_type,home_status,security_state').eq('id', parentId).maybeSingle();
    if (parentError) throw homeCreateService.failure();
    if (!parent) return res.status(404).json({ error: 'Property not found.' });
    if (parent.home_type !== 'multi_unit' || parent.home_status !== 'active' || parent.security_state !== 'normal'
      || (parent.address2 || '').trim() || !parent.address_id) {
      return res.status(409).json({ error: 'A current building with a validated address is required. Reopen its verification before creating units.' });
    }
    const batchHash = crypto.createHash('sha256').update(JSON.stringify({ parent_id: parentId, labels })).digest('hex');
    for (const [index, label] of labels.entries()) {
      const requestId = bulkUnitRequestId(batchId, index);
      const addressHash = computeAddressHash(parent.address, label, parent.city, parent.state, parent.zipcode, parent.country || 'US');
      const intent = { request_id: requestId, unit_number: label,
        home_type: 'apartment', name: label, role: 'property_manager', is_owner: false, visibility: 'private',
        bulk_parent_home_id: parentId, bulk_request_id: batchId, bulk_intent_hash: batchHash };
      const { result, prepared, error } = await homeCreateService.resolve({ actorId, requestId, intent,
        prepare: async () => {
          const { data: cached, error: cacheError } = await supabaseAdmin.from('HomeAddress').select('id')
            .eq('address_hash', addressHash).maybeSingle();
          if (cacheError) throw homeCreateService.failure();
          // A newly cached provider result must not change the original command's intent.
          return prepareHomeCreate({ ...req, body: { ...intent, address: parent.address, city: parent.city,
            state: parent.state, zip_code: parent.zipcode, country: parent.country || 'US',
            ...(cached ? { address_id: cached.id } : {}) } }, { selectAddress: true });
        } });
      if (result.committed_now && prepared) await recordCreateHomeOutcomeSafe({ ...prepared.audit,
        address_id: prepared.home.address_id, outcome: 'created', code: 'HOME_CREATED', status_code: 201,
        message: 'Private unit setup saved; verification remains required.' });
      if (result.state === 'completed') {
        results.push({ label, request_id: requestId, state: 'completed', home_id: result.home_id });
      } else if (result.state === 'rejected' && result.code === 'HOME_ALREADY_EXISTS') {
        results.push({ label, request_id: requestId, state: 'existing', home_id: result.conflict_home_id });
      } else {
        results.push({ label, request_id: requestId, state: result.state,
          code: result.code || 'HOME_CREATE_UNAVAILABLE', message: error?.body?.message || error?.body?.error
            || (result.state === 'pending' ? 'This unit is still being resolved. Retry the original batch.' : 'This unit could not be created. Review its address and verification requirements.') });
        return reply(result.state === 'pending' ? 'pending' : 'rejected');
      }
    }
    return reply('completed');
  } catch (error) {
    // Earlier completed units remain saved. The retained original recovers
    // their same IDs before attempting the first unresolved unit again.
    if (results.length) return reply('pending');
    return homeCreateService.sendError(res, error);
  }
}
const requireUnitParent = (req, res, next) => {
  if (Joi.string().uuid().validate(req.params.homeId).error) return res.status(400).json({ error: 'Invalid property.' });
  req.params.homeId = req.params.homeId.toLowerCase(); return next();
};
router.post('/:homeId/units/import', verifyToken, homeOutboundLimiter, requireUnitParent, validate(importUnitSchema), requireAuthority, createUnitBatch);
router.post('/:homeId/units/generate', verifyToken, homeOutboundLimiter, requireUnitParent, validate(generateUnitSchema), requireAuthority, createUnitBatch);

router.get('/create-commands/:requestId', verifyToken, async (req, res) => {
  res.set('Cache-Control', 'private, no-store');
  try { return homeCreateService.send(res, await homeCreateService.read(req.user.id, req.params.requestId)); }
  catch (error) { return homeCreateService.sendError(res, error); }
});
router.post('/create-commands/:requestId/cancel', verifyToken, async (req, res) => {
  res.set('Cache-Control', 'private, no-store');
  try { return homeCreateService.send(res, await homeCreateService.cancel(req.user.id, req.params.requestId)); }
  catch (error) { return homeCreateService.sendError(res, error); }
});
router.post('/', verifyToken, (req, res, next) => {
  res.set('Cache-Control', 'private, no-store');
  next();
}, validate(createHomeSchema), async (req, res) => {
  res.set('Cache-Control', 'private, no-store');
  // Older clients still receive atomic setup and address deduplication. New
  // clients persist their UUID and original body before making this request.
  const requestId = req.body.request_id || crypto.randomUUID();
  const actorId = req.user.id;
  try {
    const { result, prepared, error } = await homeCreateService.resolve({ actorId, requestId, intent: req.body,
      prepare: () => prepareHomeCreate(req) });
    if (result.committed_now) {
      await recordCreateHomeOutcomeSafe({ ...prepared.audit, address_id: prepared.home.address_id, outcome: 'created',
        code: 'HOME_CREATED', status_code: 201,
        message: 'Home and private setup saved; verification remains required.' });
      // Added while the county record couldn't be read: looked up again in the background, as a screen's own lookup
      // would be, so the record reaches the Home without waiting for a verified owner to open one.
      if (prepared.recordPending) homeRecords.finishLater({ ...prepared.home, id: result.home_id, niche_data: prepared.home.niche_data ?? null });
      // "That isn't my layout", said on the form: it reaches a person now that there's a Home to say it about.
      const niche = prepared.home.niche_data;
      if (niche?.floor_plan_answer?.answer === 'no') {
        await addressReviewService.flagRecordProblem({ homeId: result.home_id, userId: actorId, reason: {
          kind: 'floor_plan_no', sheet: niche.floor_plan.sheet, release: niche.floor_plan.release, plan: niche.floor_plan.plan.id, at: new Date().toISOString() } });
      }
      // Add Home in two steps (home_short_add): the type and details the short form left out come from the county
      // record, in the background, so creation never waits on it.
      void require('../services/homeShortAdd').fillFromRecord({ homeId: result.home_id, body: req.body, user: req.user });
      // A home outside every content region starts one, as a new viewing area
      // does (location.js); in the background, so the response doesn't wait.
      if (Number.isFinite(prepared.home.map_center_lat)) {
        ensureRegionCoverage({
          latitude: Number(prepared.home.map_center_lat),
          longitude: Number(prepared.home.map_center_lng),
          city: prepared.home.city,
          state: prepared.home.state,
          userId: actorId,
        }).catch(() => {});
      }
      if (result.ownership_claim_id) {
        try {
          const { notifyOwnershipVerificationNeeded } = require('../services/notificationService');
          await notifyOwnershipVerificationNeeded({ userId: actorId, homeName: req.body.name || req.body.address,
            homeId: result.home_id, claimId: result.ownership_claim_id });
        } catch (_) {
          logger.warn('Ownership setup notification unavailable', { homeId: result.home_id });
        }
        require('../services/adminAlerts').notifyClaimToReview({
          claim: {
            id: result.ownership_claim_id,
            home_id: result.home_id,
            claim_type: 'owner',
            method: 'doc_upload',
            created_at: result.command?.updated_at || new Date().toISOString(),
          },
          home: prepared?.home || null,
          claimantUserId: actorId,
        }).catch(() => {});
      }
    }
    // Instant Claimed status (home_instant_claim, off by default): the new private setup becomes a claimed home
    // at once unless the address watch holds it. A retry of the same request tries again; a claim is idempotent.
    if (result.state === 'completed' && result.role !== 'property_manager') {
      const claim = await homeInstantClaimService.claimPrivateSetup({ homeId: result.home_id, user: req.user,
        source: 'home_create', skipAdminAlert: Boolean(result.ownership_claim_id) });
      if (claim.reason !== 'off') {
        result.instant_claim = { claimed: claim.claimed, held: claim.reason === 'held', settles_at: claim.settlesAt || null };
      }
    }
    return homeCreateService.send(res, result, error);
  } catch (error) {
    return homeCreateService.sendError(res, error);
  }
});

/**
 * POST /api/homes/:id/instant-claim
 * Claims the caller's own private setup at once (home_instant_claim). A held claim stays a private setup.
 */
router.post('/:id/instant-claim', verifyToken, async (req, res) => {
  res.set('Cache-Control', 'private, no-store');
  if (Joi.string().uuid().validate(req.params.id).error) return res.status(400).json({ error: 'Invalid home.' });
  const claim = await homeInstantClaimService.claimPrivateSetup({ homeId: req.params.id.toLowerCase(), user: req.user,
    source: 'home_claim' });
  if (claim.claimed) return res.json({ claimed: true, home_id: claim.homeId, settles_at: claim.settlesAt });
  if (claim.reason === 'held') return res.json({ claimed: false, held: true, message: claim.message });
  return res.status(claim.status).json({ error: claim.message, code: claim.reason === 'off' ? 'HOME_CLAIM_OFF' : claim.reason });
});


/**
 * GET /api/homes/my-homes
 * Get current user's homes (owned + occupied)
 */
router.get('/my-homes', verifyToken, async (req, res) => {
  res.set('Cache-Control', 'private, no-store');
  try { res.json(await homeListService.read(req.user.id)); }
  catch (err) { homeListService.sendError(res, err); }
});

/**
 * GET /api/homes/primary
 * Oldest currently authorized shared Home; personal setup is not residency.
 */
router.get('/primary', verifyToken, async (req, res) => {
  res.set('Cache-Control', 'private, no-store');
  try { res.json(await homeListService.read(req.user.id, { primary: true })); }
  catch (err) { homeListService.sendError(res, err); }
});

const defaultHomeSchema = Joi.object({ home_id: Joi.string().uuid().required() });

/**
 * PUT /api/homes/default
 * The Home the person chooses as their default (the apps' "Your homes" sheet). It must be one they can open
 * (shared or their private setup); Place lands on it and Today follows it. GET /api/homes/primary keeps its
 * own meaning (the oldest shared Home).
 */
router.put('/default', verifyToken, validate(defaultHomeSchema), async (req, res) => {
  const userId = req.user.id;
  const homeId = req.body.home_id;
  try {
    const { homes } = await homeListService.read(userId);
    if (!homes.some(home => home.id === homeId && ['shared', 'private_setup'].includes(home.access_kind))) {
      return res.status(404).json({ error: 'You can only make a Home you can open your default.', code: 'DEFAULT_HOME_NOT_OPENABLE' });
    }
    // Insert only: new preferences start with both briefings on; choosing a
    // default home must never overwrite existing notification choices.
    const { error: rowError } = await supabaseAdmin
      .from('UserNotificationPreferences')
      .upsert({ user_id: userId, daily_briefing_enabled: true, evening_briefing_enabled: true },
        { onConflict: 'user_id', ignoreDuplicates: true });
    if (rowError) throw rowError;
    const { error } = await supabaseAdmin
      .from('UserNotificationPreferences')
      .update({ default_home_id: homeId })
      .eq('user_id', userId);
    if (error) throw error;
    require('../services/context/providerOrchestrator').clearHubTodayCache(userId);
    res.json({ default_home_id: homeId });
  } catch (err) {
    if (['HOME_LIST_UNAVAILABLE', 'HOME_LIST_ACCESS_CHANGED'].includes(err?.code)) return homeListService.sendError(res, err);
    logger.error('Failed to set the default home', { userId, errorMessage: err?.message });
    res.status(500).json({ error: 'Could not change your default home. Please retry.' });
  }
});

/**
 * GET /api/homes/invitations
 * Get all pending invitations for the current user
 * NOTE: Must be defined BEFORE /:id to avoid Express matching "invitations" as an :id param
 */
router.get('/invitations', verifyToken, async (req, res) => {
  try { res.json({ invitations: await homeInvitationService.list(req.user.id) }); }
  catch (err) { res.status(err.statusCode || 503).json({ error: err.message, code: err.code }); }
});

/**
 * GET /api/homes/invitations/next
 * Right after signing in or up: household invitations emailed to this person's confirmed address before they had an
 * account get a link of their own and the notice an account gets when invited, once each
 * (homeInvitationService.deliverEmailInvitations). { token } of the newest, which the apps and web open in their
 * invitation screen (/invite/<token>), or { token: null }.
 */
router.get('/invitations/next', verifyToken, async (req, res) => {
  res.set('Cache-Control', 'private, no-store');
  try { res.json({ token: await homeInvitationService.deliverEmailInvitations(req.user.id) }); }
  catch (err) { res.status(err.statusCode || 503).json({ error: err.message, code: err.code }); }
});

/**
 * GET /api/homes/invitations/token/:token
 * Public endpoint — look up an invitation by token.
 * Used by the invite acceptance page. No auth required so new users can see the invite.
 * Returns invite details + home info + inviter name (but no sensitive data).
 */
router.get('/invitations/token/:token', optionalAuth, async (req, res) => {
  try {
    const { ok, ...preview } = await homeInvitationService.act({ token: req.params.token, action: 'preview' });
    res.set('Cache-Control', 'no-store');
    res.json(preview);
  } catch (err) { res.status(err.statusCode || 503).json({ error: err.message, code: err.code }); }
});

const invitationDecisionNoStore = (_req, res, next) => { res.set('Cache-Control', 'private, no-store'); next(); };
// A fresh account/session scope is available even when the original invitation
// has expired or been deleted. Historical command recovery needs no Home access.
router.get('/invitations/decisions/session', invitationDecisionNoStore, verifyToken, (req, res) => {
  try { res.json({ session: getRequestSessionScope(req) }); }
  catch (error) { homeInvitationDecisions.sendError(res, error); }
});
router.get('/invitations/token/:token/decision-context', invitationDecisionNoStore, verifyToken, async (req, res) => {
  try {
    if (!requireExpectedSessionScope(req, res, { required: true })) return;
    const result = await homeInvitationDecisions.prepare({ actorId: req.user.id, token: req.params.token });
    res.json({ ...result, session: getRequestSessionScope(req) });
  } catch (error) { homeInvitationDecisions.sendError(res, error); }
});
router.get('/invitations/decisions/:requestId', invitationDecisionNoStore, verifyToken, async (req, res) => {
  try {
    if (!requireExpectedSessionScope(req, res, { required: true })) return;
    homeInvitationDecisions.send(res, await homeInvitationDecisions.read({ actorId: req.user.id,
      requestId: req.params.requestId }), getRequestSessionScope(req));
  } catch (error) { homeInvitationDecisions.sendError(res, error); }
});
router.post('/invitations/decisions', invitationDecisionNoStore, verifyToken, async (req, res) => {
  try {
    if (!requireExpectedSessionScope(req, res, { required: true })) return;
    const { request_id, token, ...intent } = req.body || {};
    homeInvitationDecisions.send(res, await homeInvitationDecisions.resolve({ actorId: req.user.id,
      requestId: request_id, token, intent }), getRequestSessionScope(req));
  } catch (error) { homeInvitationDecisions.sendError(res, error); }
});
router.post('/invitations/decisions/:requestId/cancel', invitationDecisionNoStore, verifyToken, async (req, res) => {
  try {
    if (!requireExpectedSessionScope(req, res, { required: true })) return;
    const { token, ...intent } = req.body || {};
    homeInvitationDecisions.send(res, await homeInvitationDecisions.resolve({ actorId: req.user.id,
      requestId: req.params.requestId, token, intent, cancel: true }), getRequestSessionScope(req));
  } catch (error) { homeInvitationDecisions.sendError(res, error); }
});

// Sender originals are separate from recipient decisions and membership deletion.
router.get('/invitations/sender/session', invitationDecisionNoStore, verifyToken, (req, res) => {
  try { res.json({ session:getRequestSessionScope(req) }); }
  catch (error) { homeInvitationSender.sendError(res,error); }
});
router.post('/invitations/sender/context', invitationDecisionNoStore, verifyToken, async (req,res) => {
  try {
    if (!requireExpectedSessionScope(req,res,{ required:true })) return;
    res.json({ ...await homeInvitationSender.prepare({ actorId:req.user.id, intent:req.body }), session:getRequestSessionScope(req) });
  } catch (error) { homeInvitationSender.sendError(res,error); }
});
router.get('/invitations/sender/commands/:requestId', invitationDecisionNoStore, verifyToken, async (req,res) => {
  try {
    if (!requireExpectedSessionScope(req,res,{ required:true })) return;
    homeInvitationSender.send(res,await homeInvitationSender.read({ actorId:req.user.id, requestId:req.params.requestId }),getRequestSessionScope(req));
  } catch (error) { homeInvitationSender.sendError(res,error); }
});
router.post('/invitations/sender/commands', invitationDecisionNoStore, verifyToken, homeOutboundLimiter, async (req,res) => {
  try {
    if (!requireExpectedSessionScope(req,res,{ required:true })) return;
    const { request_id,token,...intent } = req.body || {};
    homeInvitationSender.send(res,await homeInvitationSender.resolve({ actorId:req.user.id, requestId:request_id, token,intent }),getRequestSessionScope(req));
  } catch (error) { homeInvitationSender.sendError(res,error); }
});
router.post('/invitations/sender/commands/:requestId/cancel', invitationDecisionNoStore, verifyToken, async (req,res) => {
  try {
    if (!requireExpectedSessionScope(req,res,{ required:true })) return;
    const { token,...intent } = req.body || {};
    homeInvitationSender.send(res,await homeInvitationSender.resolve({ actorId:req.user.id, requestId:req.params.requestId, token,intent,cancel:true }),getRequestSessionScope(req));
  } catch (error) { homeInvitationSender.sendError(res,error); }
});
router.get('/:id/invitations', invitationDecisionNoStore, verifyToken, async (req,res) => {
  try {
    if (!requireExpectedSessionScope(req,res,{ required:true })) return;
    res.json({ invitations:await homeInvitationSender.list({actorId:req.user.id,homeId:req.params.id}),session:getRequestSessionScope(req) });
  } catch (error) { homeInvitationSender.sendError(res,error); }
});

async function acceptHomeInvitation(req, res, selector) {
  try {
    const result = await homeInvitationService.act({ ...selector, actorId: req.user.id, action: 'accept' });
    if (result.kind === 'claim_merge') {
      if (!householdClaimConfig.flags.inviteMerge) {
        return res.status(409).json({ error: 'Use the ownership flow to complete this invitation.', code: 'OWNERSHIP_FLOW_REQUIRED' });
      }
      // Ownership keeps its distinct evidence/lifecycle gateway. The ordinary
      // invitation transaction never creates ownership or falls back to it.
      const invite = result.invitation;
      const claimId = invite.proposed_preset_key.slice('claim_merge:'.length);
      const merge = await homeClaimMergeService.acceptClaimMerge({ homeId: invite.home_id, claimId, userId: req.user.id, invitationId: invite.id });
      return res.json({ occupancy: merge.occupancy, homeId: invite.home_id, merged: true,
        accepted_role_base: merge.acceptedRoleBase, accepted_as_owner: merge.acceptedAsOwner,
        claim: { id: claimId, state: 'approved', claim_phase_v2: merge.claimPhaseV2,
          terminal_reason: merge.terminalReason, merged_into_claim_id: merge.mergedIntoClaimId } });
    }
    await homeInvitationService.notifyAccepted(result, req.user.id);
    return res.json({ occupancy: result.occupancy, homeId: result.homeId });
  } catch (err) {
    logger.error('Home invitation acceptance failed', { errorCode: err.code });
    return res.status(err.statusCode || err.status || 503).json({ error: err.message, code: err.code });
  }
}

/**
 * POST /api/homes/invitations/:invitationId/accept
 */
router.post('/invitations/:invitationId/accept', verifyToken, async (req, res) => {
  await acceptHomeInvitation(req, res, { invitationId: req.params.invitationId });
});

/**
 * POST /api/homes/invitations/:invitationId/reject
 */
router.post('/invitations/:invitationId/reject', verifyToken, async (req, res) => {
  try {
    await homeInvitationService.act({ invitationId: req.params.invitationId, actorId: req.user.id, action: 'decline' });
    res.json({ message: 'Invitation rejected' });
  } catch (err) { res.status(err.statusCode || 503).json({ error: err.message, code: err.code }); }
});

/**
 * POST /api/homes/invitations/token/:token/accept
 * Accept an invitation by token (used by the acceptance page).
 * Requires auth — user must be logged in.
 */
router.post('/invitations/token/:token/accept', verifyToken, async (req, res) => {
  await acceptHomeInvitation(req, res, { token: req.params.token });
});

/**
 * POST /api/homes/invitations/token/:token/decline
 * Decline an invitation by token. Requires auth.
 */
router.post('/invitations/token/:token/decline', verifyToken, async (req, res) => {
  try {
    await homeInvitationService.act({ token: req.params.token, actorId: req.user.id, action: 'decline' });
    res.json({ message: 'Invitation declined' });
  } catch (err) { res.status(err.statusCode || 503).json({ error: err.message, code: err.code }); }
});

/**
 * Helper: get default permissions for a role
 */
function getRolePermissions(role) {
  const perms = {
    can_manage_home: false,
    can_manage_finance: false,
    can_manage_access: false,
    can_manage_tasks: true,
    can_view_sensitive: false,
  };

  switch (role) {
    case 'owner':
      return { can_manage_home: true, can_manage_finance: true, can_manage_access: true, can_manage_tasks: true, can_view_sensitive: true };
    case 'property_manager':
      return { can_manage_home: true, can_manage_finance: true, can_manage_access: true, can_manage_tasks: true, can_view_sensitive: true };
    case 'family':
    case 'roommate':
    case 'tenant':
      return { ...perms, can_manage_finance: true, can_view_sensitive: true };
    case 'caregiver':
      return { ...perms, can_view_sensitive: true };
    case 'guest':
      return { ...perms, can_manage_tasks: false };
    default:
      return perms;
  }
}

/**
 * GET /my-claims - Get the current user's residency claims
 * IMPORTANT: Must be before /:id to avoid route collision.
 */
const residencyProgress = require('../services/homeResidencyProgressService');
const personalResidencyNoStore = (_req, res, next) => { res.set('Cache-Control', 'private, no-store'); next(); };
router.get('/my-residency', personalResidencyNoStore, verifyToken, async (req, res) => {
  try { return res.json(await residencyProgress.list(req.user.id, req.query.after)); }
  catch (error) { return residencyProgress.sendError(res, error); }
});
router.get('/:id/my-residency', personalResidencyNoStore, verifyToken, async (req, res) => {
  try { return res.json(await residencyProgress.read(req.params.id, req.user.id)); }
  catch (error) { return residencyProgress.sendError(res, error); }
});

router.get('/my-claims', personalResidencyNoStore, verifyToken, async (req, res) => {
  try { return res.json(await residencyProgress.legacyList(req.user.id, req.query.after)); }
  catch (error) { return residencyProgress.sendError(res, error); }
});

/**
 * GET /discover - Search discoverable homes (public_preview)
 * Query:
 *   q (required, min 2)
 *   limit (default 20, max 50)
 *   offset (default 0)
 */
router.get('/discover', verifyToken, async (req, res) => {
  try {
    const userId = req.user.id;
    const { q = '', limit = 20, offset = 0 } = req.query;
    const queryText = String(q || '').trim();
    const normalizedQuery = queryText.toLowerCase();
    const tokens = normalizedQuery.split(/\s+/).filter(Boolean).slice(0, 6);
    const primaryToken = tokens[0] || normalizedQuery;
    // A word also matches in its spelled-out form, so "NE 4th Ave" and
    // "Northeast 4th Avenue" find each other: a picked address suggestion
    // spells words out, a saved home may not. The typed form still counts
    // too, so a half-typed "st" keeps matching "Stanley".
    const expandedQuery = expandAbbreviations(normalizedQuery);
    const expandedTokens = tokens.map((token) => expandAbbreviations(token));
    const safeLimit = Math.min(parseInt(limit) || 20, 50);
    const safeOffset = Math.max(parseInt(offset) || 0, 0);

    if (queryText.length < 2) {
      return res.status(400).json({ error: 'Query must be at least 2 characters' });
    }

    const fullSearchTerm = ilikeContains(queryText);
    const broadSearchTerm = ilikeContains(primaryToken);
    const candidateLimit = Math.min(Math.max((safeOffset + safeLimit) * 8, 80), 400);
    const fields = 'id, name, address, city, state, zipcode, home_type, visibility, owner_id, privacy_mask_level';

    // The homes this person lives in are found too, private or not: nobody else is shown them.
    const [publicRes, livedRes] = await Promise.all([
      supabaseAdmin
        .from('Home')
        .select(fields)
        .eq('visibility', 'public_preview')
        .eq('home_status', 'active')
        .in('privacy_mask_level', ['normal'])
        .or(
          `name.ilike.${fullSearchTerm},address.ilike.${fullSearchTerm},city.ilike.${fullSearchTerm},state.ilike.${fullSearchTerm},zipcode.ilike.${fullSearchTerm},name.ilike.${broadSearchTerm},address.ilike.${broadSearchTerm},city.ilike.${broadSearchTerm},state.ilike.${broadSearchTerm},zipcode.ilike.${broadSearchTerm}`
        )
        .order('created_at', { ascending: false })
        .range(0, candidateLimit - 1),
      supabaseAdmin.from('HomeOccupancy')
        .select('home_id, verification_status, verification_source, home:home_id(created_by_user_id)')
        .eq('user_id', userId).eq('is_active', true).or(notEndedYet()),
    ]);
    // Whoever added the home finds it too while they still have to prove that they own it. Somebody who only asked to
    // join doesn't.
    const addedIds = new Set((livedRes.data || [])
      .filter((o) => String(o.home?.created_by_user_id || '') === String(userId)).map((o) => o.home_id));
    const livedIds = (livedRes.data || []).filter((o) => inHousehold(o) || addedIds.has(o.home_id)).map((o) => o.home_id);
    const ownRes = livedIds.length > 0
      ? await supabaseAdmin.from('Home').select(fields).eq('home_status', 'active').in('id', livedIds)
      : { data: [] };
    const error = publicRes.error || livedRes.error || ownRes.error;

    if (error) {
      logger.error('Home discover search error', { error: error.message });
      return res.status(500).json({ error: 'Failed to search homes' });
    }

    const rows = [...new Map([...(ownRes.data || []), ...(publicRes.data || [])].map((h) => [h.id, h])).values()];
    if (rows.length === 0) {
      return res.json({ homes: [] });
    }

    const homeIds = rows.map((h) => h.id);
    const ownerIds = [...new Set(rows.map((h) => h.owner_id).filter(Boolean))];

    const [ownersRes, membershipRes, claimsRes] = await Promise.all([
      ownerIds.length > 0
        ? supabaseAdmin
            .from('User')
            .select('id, username, name, first_name, last_name, profile_picture_url')
            .in('id', ownerIds)
        : Promise.resolve({ data: [] }),
      onlyHousehold(supabaseAdmin
        .from('HomeOccupancy')
        .select('home_id')
        .eq('user_id', userId)
        .in('home_id', homeIds)),
      supabaseAdmin
        .from('HomeResidencyClaim')
        .select('home_id, status')
        .eq('status', 'pending')
        .eq('user_id', userId)
        .in('home_id', homeIds),
    ]);

    const ownerMap = new Map((ownersRes.data || []).map((o) => [o.id, o]));
    const memberSet = new Set((membershipRes.data || []).map((m) => m.home_id));
    const claimMap = new Map((claimsRes.data || []).map((c) => [c.home_id, c.status]));
    // A member sees the owner by the Local Profile they show neighbors (services/chatPeople.js).
    const ownerPeople = await loadChatPeople(rows
      .filter((h) => memberSet.has(h.id) || h.owner_id === userId).map((h) => h.owner_id));

    const ranked = rows
      .map((h) => {
        const owner = ownerMap.get(h.owner_id) || null;
        const ownerName = owner
          ? owner.name || [owner.first_name, owner.last_name].filter(Boolean).join(' ') || owner.username
          : null;
        const member = memberSet.has(h.id) || h.owner_id === userId;
        // The home they added themselves: its name and address are theirs, its proven owner may be somebody else.
        const theirs = member || addedIds.has(h.id);

        const searchable = [
          theirs ? h.name : null,
          h.address,
          h.city,
          h.state,
          h.zipcode,
          member ? ownerName : null,
          member ? owner?.username : null,
        ]
          .filter(Boolean)
          .join(' ')
          .toLowerCase();
        const expandedSearchable = expandAbbreviations(searchable);
        const knowsEveryWord = tokens.every((token, i) => searchable.includes(token)
          || expandedSearchable.includes(expandedTokens[i]));

        const homeName = String(h.name || '').toLowerCase();
        const address = String(h.address || '').toLowerCase();
        const expandedName = expandAbbreviations(homeName);
        const expandedAddress = expandAbbreviations(address);

        let score = 4;
        if (homeName === normalizedQuery || address === normalizedQuery
          || expandedName === expandedQuery || expandedAddress === expandedQuery) {
          score = 0;
        } else if (homeName.startsWith(normalizedQuery) || address.startsWith(normalizedQuery)
          || expandedName.startsWith(expandedQuery) || expandedAddress.startsWith(expandedQuery)) {
          score = 1;
        } else if (searchable.includes(normalizedQuery) || expandedSearchable.includes(expandedQuery)) {
          score = 2;
        } else if (knowsEveryWord) {
          score = 3;
        }

        // Privacy promise: outsiders see the street, never the house number
        // or unit — unless they typed that number themselves (the join /
        // claim flow), or already belong to the home. A claim alone is not access.
        const reveal = theirs || queryKnowsNumber(tokens, h.address);

        return {
          id: h.id,
          name: theirs ? h.name || null : null,
          address: reveal ? h.address : redactStreet(h.address),
          address_redacted: !reveal,
          city: h.city,
          state: h.state,
          zipcode: reveal ? h.zipcode : null,
          home_type: h.home_type || null,
          visibility: h.visibility,
          // Knowing an address is not permission to link its resident's account.
          owner: serializeOwnerForViewer(chatPersonRow(owner, ownerPeople), { reveal: member }),
          is_member: memberSet.has(h.id) || addedIds.has(h.id),
          claim_status: claimMap.get(h.id) || null,
          _score: score,
          _knowsEveryWord: knowsEveryWord,
        };
      })
      .filter((h) => h._knowsEveryWord)
      .sort((a, b) => {
        if (a._score !== b._score) return a._score - b._score;
        return String(a.address || '').localeCompare(String(b.address || ''));
      });

    const result = ranked
      .slice(safeOffset, safeOffset + safeLimit)
      .map(({ _score, _knowsEveryWord, ...rest }) => rest);

    res.json({ homes: result });
  } catch (err) {
    logger.error('Home discover error', { error: err.message });
    res.status(500).json({ error: 'Failed to search homes' });
  }
});

/**
 * GET /:id/public-profile - Public home preview + claim state
 */
router.get('/:id/public-profile', verifyToken, async (req, res) => {
  try {
    const { id: homeId } = req.params;
    const userId = req.user.id;

    const { data: home, error } = await supabaseAdmin
      .from('Home')
      .select('id, name, address, city, state, zipcode, home_type, visibility, owner_id, description, created_at, created_by_user_id, privacy_mask_level')
      .eq('id', homeId)
      .single();

    if (error || !home) {
      return res.status(404).json({ error: 'Home not found' });
    }

    // Only current household access reveals private identity/address fields.
    // A creator or active claimant may inspect a redacted preview while
    // onboarding, but a claim itself is never a membership credential.
    const access = await checkHomePermission(homeId, userId);
    if (access.readFailed) return res.status(503).json({ error: 'Could not check home access. Try again.' });
    const isCreator = home.created_by_user_id === userId;
    const reveal = access.hasAccess;
    // "Invite only" keeps even a public-preview home closed to outsiders who
    // only have the link; Stealth stays visible by link.
    const openByLink = home.visibility === 'public_preview' && home.privacy_mask_level !== 'invite_only_discovery';
    let canView = reveal || openByLink || isCreator;
    if (!canView) canView = await hasPendingHomeClaim(homeId, userId);
    if (!canView) {
      return res.status(403).json({ error: 'This home is not publicly discoverable' });
    }

    const { data: verifiedOwnerRows } = await supabaseAdmin
      .from('HomeOwner')
      .select('subject_id, is_primary_owner')
      .eq('home_id', homeId)
      .eq('subject_type', 'user')
      .eq('owner_status', 'verified');

    const hasVerifiedOwner = (verifiedOwnerRows || []).length > 0;
    const sortedVerified = [...(verifiedOwnerRows || [])].sort(
      (a, b) => Number(!!b.is_primary_owner) - Number(!!a.is_primary_owner),
    );
    const ownerSubjectIdForDisplay = sortedVerified[0]?.subject_id || home.owner_id || null;

    const [ownerRes, claimRes, memberRes] = await Promise.all([
      ownerSubjectIdForDisplay
        ? supabaseAdmin
          .from('User')
          .select('id, username, name, first_name, last_name, profile_picture_url')
          .eq('id', ownerSubjectIdForDisplay)
          .single()
        : Promise.resolve({ data: null }),
      supabaseAdmin
        .from('HomeResidencyClaim')
        .select('id, status, created_at')
        .eq('status', 'pending')
        .eq('home_id', homeId)
        .eq('user_id', userId)
        .order('created_at', { ascending: false })
        .limit(1)
        .maybeSingle(),
      onlyHousehold(supabaseAdmin
        .from('HomeOccupancy')
        .select('id')
        .eq('home_id', homeId)
        .eq('user_id', userId))
        .maybeSingle(),
    ]);

    // One projection for outsiders, shared with the privacy mirror
    // (identity-center view-as?surface=home) so the two can never drift.
    // Household members see the owner by the Local Profile they show neighbors (services/chatPeople.js).
    const owner = serializeOwnerForViewer(reveal && ownerRes.data
      ? chatPersonRow(ownerRes.data, await loadChatPeople([ownerRes.data.id])) : ownerRes.data, { reveal });

    res.json({
      home: serializeHomeForViewer(home, { reveal }),
      owner,
      has_verified_owner: hasVerifiedOwner,
      is_member: !!memberRes.data,
      claim: claimRes.data || null,
    });
  } catch (err) {
    logger.error('Home public profile error', { error: err.message, homeId: req.params.id });
    res.status(500).json({ error: 'Failed to fetch home profile' });
  }
});

/**
 * POST /:id/request-household-from-owner
 * Non-member asks verified owner(s) to add them (in-app notification).
 */
router.post('/:id/request-household-from-owner', verifyToken, validate(requestHouseholdFromOwnerSchema), async (req, res) => {
  try {
    // Read before anything is saved: an owner on either side of a block with the requester isn't told about the request.
    // The answer counts every owner, so it never says who blocked whom.
    const blocked = await homeInvitationService.blockedAround(req.user.id);
    const result = await homeInvitationService.write({ homeId: req.params.id, actorId: req.user.id,
      action: 'request', payload: { requested_identity: req.body.requested_identity } });
    try {
      const told = [...new Set([...result.notify_user_ids, ...await homeInvitationService.adminsOf(req.params.id)])]
        .filter((id) => id !== req.user.id && !blocked.has(id));
      await require('../services/notificationService').notifyHouseholdAccessRequest({
        ownerUserIds: told, requesterName: await homeInvitationService.personName(req.user.id, 'Someone', told, 'askingForAHome'), homeLabel: result.home_label,
        homeId: req.params.id, requesterUserId: req.user.id, requestedIdentity: req.body.requested_identity,
        requestId: result.request_id,
      });
    } catch (err) { logger.error('Household request notification failed after commit', { errorCode: err.code }); }
    res.json({ ok: true, notified_owners: result.notify_user_ids.length });
  } catch (err) { res.status(err.statusCode || 503).json({ error: err.message, code: err.code }); }
});

/**
 * GET /:id/household-access-requests
 * List access requests (verified owners or members.manage).
 */
router.get('/:id/household-access-requests', verifyToken, async (req, res) => {
  try {
    const status = typeof req.query.status === 'string' ? req.query.status.toLowerCase() : 'pending';
    res.json({ requests: await homeInvitationService.listRequests(req.params.id, req.user.id, status) });
  } catch (err) {
    logger.error('household-access-requests list error', { errorCode: err.code });
    res.status(err.statusCode || 503).json({ error: err.message, code: err.code });
  }
});

/**
 * POST /:id/household-access-requests/:requestId/approve
 */
router.post('/:id/household-access-requests/:requestId/approve', verifyToken, async (req, res) => {
  try {
    const result = await homeInvitationService.write({ homeId: req.params.id, actorId: req.user.id,
      action: 'approve_request', payload: { request_id: req.params.requestId } });
    await homeInvitationService.notifyCreated(result);
    res.json({ ok: true, message: 'Invitation created' });
  } catch (err) { res.status(err.statusCode || 503).json({ error: err.message, code: err.code }); }
});

/**
 * POST /:id/household-access-requests/:requestId/reject
 */
router.post('/:id/household-access-requests/:requestId/reject', verifyToken, async (req, res) => {
  try {
    const result = await homeInvitationService.write({ homeId: req.params.id, actorId: req.user.id,
      action: 'reject_request', payload: { request_id: req.params.requestId } });
    if (!result.replayed) {
      try {
        // The address they asked to join; not the household's own name for it, nor who declined.
        const { data: home } = await supabaseAdmin.from('Home').select('address').eq('id', req.params.id).maybeSingle();
        await require('../services/notificationService').notifyHouseholdAccessRequestRejected({
          requesterUserId: result.target_id, homeLabel: home?.address || null,
        });
      } catch (err) { logger.error('Household rejection notification failed after commit', { errorCode: err.code }); }
    }
    res.json({ ok: true });
  } catch (err) { res.status(err.statusCode || 503).json({ error: err.message, code: err.code }); }
});

/**
 * GET /api/homes/:id
 * Get home details with occupants
 */
router.get('/:id', verifyToken, async (req, res) => {
  res.set('Cache-Control', 'private, no-store');
  if (Joi.string().uuid().validate(req.params.id).error) return res.status(400).json({ error: 'Invalid Home id' });
  try { res.json(await homeDetailService.detail(req.params.id, req.user.id)); }
  catch (err) { homeDetailService.sendError(res, err); }
});

/**
 * GET /api/homes/:id/property-details
 * Resolve ATTOM-backed property details for a home, using saved home data,
 * raw ATTOM cache, or live ATTOM fetches as needed. The county record (the
 * ATTOM bundle and its labeled `county_record` sections) is for verified
 * owners; everyone else gets the Home's own facts (OWNER_ONLY).
 */
router.get('/:id/property-details', verifyToken, async (req, res) => {
  res.set('Cache-Control', 'private, no-store');
  if (Joi.string().uuid().validate(req.params.id).error) return res.status(400).json({ error: 'Invalid Home id' });
  const wanted = recordVocabulary.wantsRecordVocabulary(req);
  try { res.json(recordVocabulary.propertyDetail(await homeDetailService.propertyDetail(req.params.id, req.user.id, { sharedFacts: wanted }), wanted)); }
  catch (err) { homeDetailService.sendError(res, err); }
});

/**
 * GET /api/homes
 * Get all homes for current user (owned + occupied)
 */
router.get('/', verifyToken, async (req, res) => {
  res.set('Cache-Control', 'private, no-store');
  try { res.json(await homeListService.read(req.user.id, { legacy: true })); }
  catch (err) { homeListService.sendError(res, err); }
});

/**
 * PATCH /api/homes/:id
 * Update home details (owner only)
 */
// `required`: the household asked for this and is told if it fails; a plain edit's who and when never fails the edit.
async function commitFactChange(factChange, { homeId, actorId, required }) {
  try {
    await factChange.commit();
  } catch (error) {
    logger.warn('Home facts not saved', { homeId, error: error.message });
    if (required) throw error;
    return;
  }
  // A fact the record keeps showing, where the household disagrees: a person looks at it.
  for (const conflict of factChange.conflicts) {
    await addressReviewService.flagRecordProblem({ homeId, userId: actorId, reason: { kind: 'household_conflict', ...conflict, at: new Date().toISOString() } });
  }
}

// The same transaction as Settings rechecks current authority after taking the Home lock, preserves address identity,
// and audits the whole edit. Null when saved; otherwise the answer to send.
async function saveHomeColumns(homeId, actorId, fields) {
  const { data, error } = await supabaseAdmin.rpc('update_home_settings', {
    p_home_id: homeId, p_actor_id: actorId, p_fields: fields, p_preferences: {},
  });
  if (error || !data || typeof data.ok !== 'boolean') {
    return { status: 503, body: { error: 'The home change could not be confirmed. Reload before trying again.' } };
  }
  if (!data.ok) {
    if (data.code === 'HOME_ADDRESS_CHANGE_REQUIRED') {
      return { status: 409, body: { error: 'The address and unit identify this home. Add a new home for a different address.', code: data.code } };
    }
    const status = { HOME_SETTINGS_INVALID: 400, HOME_NOT_FOUND: 404, HOME_SETTINGS_DENIED: 403 }[data.code] || 503;
    return { status, body: { error: status === 400 ? 'Invalid home details.' : 'Current permission to change this home could not be confirmed.', code: data.code } };
  }
  return null;
}

router.patch('/:id', verifyToken, requireSharedHomeContent, validate(updateHomeSchema), async (req, res) => {
  try {
    const { household_facts: asked, ...fields } = req.body;
    if (typeof fields.name === 'string' && !fields.name.trim()) fields.name = null;
    const factChange = await homeDetailService.factChange({ homeId: req.params.id, actorId: req.user.id, asked, fields });
    Object.assign(fields, factChange?.columns);
    if (Object.keys(fields).length) {
      const refused = await saveHomeColumns(req.params.id, req.user.id, fields);
      if (refused) return res.status(refused.status).json(refused.body);
    } else if (factChange?.changed.length) {
      await writeAuditLog(req.params.id, req.user.id, 'home_facts_updated', 'Home', req.params.id, { fields: factChange.changed });
    }
    if (factChange) await commitFactChange(factChange, { homeId: req.params.id, actorId: req.user.id, required: Boolean(asked) });
    // Use the same permission-filtered projection as GET; a successful edit
    // must not expose private fields that the editor cannot normally read.
    const { home } = await homeDetailService.detail(req.params.id, req.user.id);
    res.json({ message: 'Home updated successfully', home });
  } catch (err) {
    homeDetailService.sendError(res, err);
  }
});

/**
 * POST /api/homes/:id/record-problem
 * "Report a problem" on a fact the household can't correct: it reaches Pantopus review
 * and nothing on the page changes.
 */
router.post('/:id/record-problem', verifyToken, requireSharedHomeContent, validate(recordProblemSchema), async (req, res) => {
  try { res.json(await homeDetailService.reportRecordProblem(req.params.id, req.user.id, req.body)); }
  catch (err) { homeDetailService.sendError(res, err); }
});

/**
 * POST /api/homes/:id/floor-plan-answer
 * "Is this your layout?" for a unit the building's sheet names. A no reaches Pantopus review and nothing shown changes.
 */
router.post('/:id/floor-plan-answer', verifyToken, requireSharedHomeContent, validate(floorPlanAnswerSchema), async (req, res) => {
  try {
    const result = await homeDetailService.answerFloorPlan(req.params.id, req.user.id, req.body.answer);
    await writeAuditLog(req.params.id, req.user.id, 'home_floor_plan_answer', 'Home', req.params.id, { answer: req.body.answer });
    res.json(result);
  } catch (err) { homeDetailService.sendError(res, err); }
});

// A household's own report (services/householdDocuments): one PDF, in memory only. It is never written anywhere.
const receiveDocument = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: DOCUMENT_MAX_BYTES, files: 1, fields: 4, parts: 5, fieldSize: 1024 },
}).single('file');

function documentUpload(req, res, next) {
  receiveDocument(req, res, (err) => {
    if (!err) return next();
    const code = err.code === 'LIMIT_FILE_SIZE' ? 'PDF_TOO_LARGE' : 'PDF_UNREADABLE';
    return householdDocuments.sendError(res, householdDocuments.failure(code), homeDetailService.sendError);
  });
}

/**
 * POST /api/homes/:id/document-facts/read
 * "Add from a document": a verified member's PDF of this home's inspection report, appraisal or listing sheet. It is
 * read in memory and dropped; the answer lists the facts it states, for the household to check. Nothing is saved.
 */
router.post('/:id/document-facts/read', verifyToken, (req, res, next) => {
  if (!householdDocuments.enabled()) return res.status(404).json({ error: 'Not found', code: 'HOME_DOCUMENTS_OFF' });
  return next();
}, requireSharedHomeContent, homeDocumentFactsLimiter, documentUpload, async (req, res) => {
  res.set('Cache-Control', 'private, no-store');
  try {
    res.json(await householdDocuments.read({ homeId: req.params.id, actorId: req.user.id, bytes: req.file?.buffer }));
  } catch (err) {
    householdDocuments.sendError(res, err, homeDetailService.sendError);
  } finally {
    // The report's bytes go no further than this request.
    req.file?.buffer?.fill(0);
    if (req.file) req.file.buffer = null;
  }
});

/**
 * POST /api/homes/:id/document-facts
 * The facts the household kept from its report: saved as its own entries (as "Fix something" saves them) and, for
 * the systems' years, in Place's Home systems. Each says which report it came from.
 */
router.post('/:id/document-facts', verifyToken, (req, res, next) => {
  if (!householdDocuments.enabled()) return res.status(404).json({ error: 'Not found', code: 'HOME_DOCUMENTS_OFF' });
  return next();
}, requireSharedHomeContent, validate(documentFactsSchema), async (req, res) => {
  const homeId = req.params.id;
  const actorId = req.user.id;
  try {
    const { asked, systems } = await householdDocuments.prepare({ homeId, actorId, kind: req.body.kind, facts: req.body.facts });
    const factChange = asked.length ? await homeDetailService.factChange({ homeId, actorId, asked, fields: {} }) : null;
    if (factChange && Object.keys(factChange.columns).length) {
      const refused = await saveHomeColumns(homeId, actorId, factChange.columns);
      if (refused) return res.status(refused.status).json(refused.body);
    }
    if (factChange) await commitFactChange(factChange, { homeId, actorId, required: true });
    await householdDocuments.saveSystems({ homeId, actorId, kind: req.body.kind, systems });
    await writeAuditLog(homeId, actorId, 'home_document_facts_saved', 'Home', homeId, {
      kind: req.body.kind, fields: [...(factChange?.changed || []), ...systems.map((system) => `system:${system.key}`)],
    });
    res.json({ message: householdDocuments.savedMessage(req.body.kind, req.body.facts.length) });
  } catch (err) {
    householdDocuments.sendError(res, err, homeDetailService.sendError);
  }
});

/**
 * DELETE /api/homes/:id
 * Delete home (owner only)
 */
router.delete('/:id', verifyToken, async (req, res) => {
  try {
    await homeAuthorityService.deleteHome(req.params.id, req.user.id);
    res.json({ message: 'Home deleted successfully' });
  } catch (err) {
    logger.error('Home delete error', { errorCode: err.code, homeId: req.params.id });
    res.status(err.statusCode || 503).json({ error: err.message, code: err.code });
  }
});

/**
 * POST /api/homes/:id/attach
 * Attach user to home (owner only or with verification in future)
 */
router.post('/:id/attach', verifyToken, validate(attachDetachSchema), async (req, res) => {
  try {
    const result = await homeResidencyService.review({ homeId: req.params.id, actorId: req.user.id,
      action: 'attach', targetId: req.body.userId });
    // The SQL names the person by the account; they go by their Local Profile (services/chatPeople.js).
    const user = chatPersonRow(result.user, await loadChatPeople([result.target_id]));
    res.json({
      message: result.replayed ? 'User is already attached to this home' : `${user.name} attached to home successfully`,
      occupancy: { id: result.occupancy.id, homeId: req.params.id, userId: result.target_id,
        username: user.username, name: user.name, attachedAt: result.occupancy.created_at },
    });
  } catch (err) {
    logger.error('Attach user error', { errorCode: err.code, homeId: req.params.id });
    res.status(err.statusCode || 503).json({ error: err.message, code: err.code });
  }
});

/**
 * POST /api/homes/:id/detach
 * Detach user from home (owner only)
 */
router.post('/:id/detach', verifyToken, validate(attachDetachSchema), async (req, res) => {
  try {
    await homeAuthorityService.mutateMember({ homeId: req.params.id, actorId: req.user.id,
      targetId: req.body.userId, action: 'remove' });
    res.json({ message: 'User detached from home successfully' });
  } catch (err) {
    logger.error('Detach user error', { errorCode: err.code, homeId: req.params.id });
    res.status(err.statusCode || 503).json({ error: err.message, code: err.code });
  }
});

/**
 * POST /api/homes/:id/move-out
 * Self-initiated move-out. Soft-deactivates the caller's occupancy,
 * revokes non-primary ownership and residency letters in one transaction.
 * Primary owners must complete ownership transfer before leaving.
 */
router.post('/:id/move-out', verifyToken, async (req, res) => {
  try {
    const result = await homeAuthorityService.mutateMember({ homeId: req.params.id, actorId: req.user.id,
      targetId: req.user.id, action: 'remove' });
    // Membership, credentials and vacancy are committed together. Notify only
    // the current recipients returned by that transaction after it succeeds.
    if (result.notify_user_ids?.length) {
      try {
        const userName = await homeInvitationService.personName(req.user.id, 'A member', result.notify_user_ids);
        await require('../services/notificationService').createBulkNotifications(result.notify_user_ids.map(userId => ({
          userId, type: 'member_moved_out', title: 'Member moved out', body: `${userName} has moved out.`,
          link: `/homes/${req.params.id}/members`, metadata: { home_id: req.params.id, moved_out_user_id: req.user.id },
        })));
      } catch (error) {
        logger.warn('Failed to send move-out notifications (non-fatal)', { error: error.message });
      }
    }
    res.json({ message: 'You have been removed from this home', homeId: req.params.id,
      ...(result.reconciled_stale_occupancy ? { reconciled_stale_occupancy: true } : {}) });
  } catch (err) {
    logger.error('Move-out error', { errorCode: err.code, homeId: req.params.id });
    res.status(err.statusCode || 503).json({ error: err.message, code: err.code });
  }
});

/**
 * POST /api/homes/:id/challenge-member/:occupancyId
 * An authority challenges a provisional member during the challenge window.
 * Suspends only the current target occupancy under the promotion/review lock.
 */
const postcardReview = require('../services/homePostcardVerificationService');
router.post('/:id/challenge-member/:occupancyId', (_req, res, next) => {
  res.set('Cache-Control', 'private, no-store'); next();
}, verifyToken, async (req, res) => {
  try { res.json(await postcardReview.challenge({ homeId: req.params.id, actorId: req.user.id, occupancyId: req.params.occupancyId })); }
  catch (error) { postcardReview.sendError(res, error); }
});

/**
 * GET /api/homes/:id/occupants
 * Active household members (occupancy rows). Move-outs keep historical rows with is_active=false;
 * those are omitted here so Members UI only shows current members.
 * Pass ?include_inactive=1 to include moved-out / inactive occupancies (audit-style consumers).
 */
router.get('/:id/occupants', verifyToken, async (req, res) => {
  res.set('Cache-Control', 'private, no-store');
  if (Joi.string().uuid().validate(req.params.id).error) return res.status(400).json({ error: 'Invalid Home id' });
  if (req.query.include_inactive !== undefined && !['0', '1'].includes(req.query.include_inactive)) {
    return res.status(400).json({ error: 'Invalid household history filter' });
  }
  try { res.json(await homeDetailService.members(req.params.id, req.user.id, { history: req.query.include_inactive === '1' })); }
  catch (err) { homeDetailService.sendError(res, err); }
});

/**
 * POST /api/homes/:id/private-data
 * Add private data to home (owner/occupants only)
 */
router.post('/:id/private-data', verifyToken, validate(homeDataSchema), async (req, res) => {
  res.set('Cache-Control', 'private, no-store');
  try {
    const { id: homeId } = req.params;
    const { type, data } = req.body;
    const userId = req.user.id;

    const { mode, access } = await homeListService.readAccessState(homeId, userId);
    if (mode !== 'shared' || !access.permissions.includes('home.edit')) {
      return res.status(403).json({ error: 'You do not have access to this home' });
    }

    // Insert private data
    const { data: privateData, error } = await supabaseAdmin
      .from('HomePrivateData')
      .insert({
        home_id: homeId,
        type,
        data,
        created_by: userId
      })
      .select()
      .single();

    if (error) {
      logger.error('Error adding private data', { error: error.message, homeId, type });
      return res.status(500).json({ error: 'Failed to add private data' });
    }

    logger.info('Private data added', { homeId, type, userId });

    res.status(201).json({
      message: 'Private data added successfully',
      data: privateData
    });

  } catch (err) {
    logger.error('Private data creation error', { error: err.message, homeId: req.params.id });
    res.status(500).json({ error: 'Failed to add private data' });
  }
});

/**
 * GET /api/homes/:id/private-data
 * Get all private data for home (owner/occupants only)
 */
router.get('/:id/private-data', verifyToken, async (req, res) => {
  res.set('Cache-Control', 'private, no-store');
  try {
    const { id: homeId } = req.params;
    const userId = req.user.id;
    const { type } = req.query;

    const { mode, access } = await homeListService.readAccessState(homeId, userId);
    if (mode !== 'shared' || !access.permissions.includes('sensitive.view')) {
      return res.status(403).json({ error: 'You do not have access to this home' });
    }

    // Both legacy tables carry the same visibility enum as Home documents.
    const { allowed } = await homeDocumentVisibilities(homeId, userId, access);
    let query = supabaseAdmin
      .from('HomePrivateData')
      .select(`
        *,
        creator:created_by (
          username,
          name
        )
      `)
      .eq('home_id', homeId)
      .in('visibility', allowed)
      .order('created_at', { ascending: false });

    if (type) {
      query = query.eq('type', type);
    }

    const { data: privateData, error } = await query;

    if (error) {
      logger.error('Error fetching private data', { error: error.message, homeId });
      return res.status(500).json({ error: 'Failed to fetch private data' });
    }

    res.json({
      privateData: await withNamedCreators(privateData)
    });

  } catch (err) {
    logger.error('Private data fetch error', { error: err.message, homeId: req.params.id });
    res.status(500).json({ error: 'Failed to fetch private data' });
  }
});

// Who added a Home's note, in the keys its row has (username, name): as neighbors see them (services/chatPeople.js).
async function withNamedCreators(rows) {
  const people = await loadChatPeople((rows || []).map((row) => row.created_by));
  return (rows || []).map((row) => {
    if (!row.creator) return row;
    const { username, name } = chatPersonRow({ id: row.created_by, ...row.creator }, people);
    return { ...row, creator: { username, name } };
  });
}

/**
 * POST /api/homes/:id/public-data
 * Add public data to home (owner/occupants only)
 */
router.post('/:id/public-data', verifyToken, validate(homeDataSchema), async (req, res) => {
  res.set('Cache-Control', 'private, no-store');
  try {
    const { id: homeId } = req.params;
    const { type, data } = req.body;
    const userId = req.user.id;

    const { mode, access } = await homeListService.readAccessState(homeId, userId);
    if (mode !== 'shared' || !access.permissions.includes('home.edit')) {
      return res.status(403).json({ error: 'You do not have access to this home' });
    }

    // Insert public data
    const { data: publicData, error } = await supabaseAdmin
      .from('HomePublicData')
      .insert({
        home_id: homeId,
        type,
        data,
        created_by: userId
      })
      .select()
      .single();

    if (error) {
      logger.error('Error adding public data', { error: error.message, homeId, type });
      return res.status(500).json({ error: 'Failed to add public data' });
    }

    logger.info('Public data added', { homeId, type, userId });

    res.status(201).json({
      message: 'Public data added successfully',
      data: publicData
    });

  } catch (err) {
    logger.error('Public data creation error', { error: err.message, homeId: req.params.id });
    res.status(500).json({ error: 'Failed to add public data' });
  }
});

/**
 * GET /api/homes/:id/public-data
 * Get all public data for home (anyone with home access)
 */
router.get('/:id/public-data', verifyToken, async (req, res) => {
  res.set('Cache-Control', 'private, no-store');
  try {
    const { id: homeId } = req.params;
    const userId = req.user.id;
    const { type } = req.query;

    const { mode, access } = await homeListService.readAccessState(homeId, userId);
    if (mode !== 'shared' || !access.permissions.includes('home.view')) {
      return res.status(403).json({ error: 'You do not have access to this home' });
    }

    // Both legacy tables carry the same visibility enum as Home documents.
    const { allowed } = await homeDocumentVisibilities(homeId, userId, access);
    let query = supabaseAdmin
      .from('HomePublicData')
      .select(`
        *,
        creator:created_by (
          username,
          name
        )
      `)
      .eq('home_id', homeId)
      .in('visibility', allowed)
      .order('created_at', { ascending: false });

    if (type) {
      query = query.eq('type', type);
    }

    const { data: publicData, error } = await query;

    if (error) {
      logger.error('Error fetching public data', { error: error.message, homeId });
      return res.status(500).json({ error: 'Failed to fetch public data' });
    }

    res.json({
      publicData: await withNamedCreators(publicData)
    });

  } catch (err) {
    logger.error('Public data fetch error', { error: err.message, homeId: req.params.id });
    res.status(500).json({ error: 'Failed to fetch public data' });
  }
});

/**
 * DELETE /api/homes/:id/private-data/:dataId
 * Delete private data entry (creator or owner only)
 */
router.delete('/:id/private-data/:dataId', verifyToken, async (req, res) => {
  res.set('Cache-Control', 'private, no-store');
  try {
    const { id: homeId, dataId } = req.params;
    const userId = req.user.id;

    // Attribution does not retain access after leaving a household. Check current
    // shared authority before looking up the record, including Home security state.
    const { mode, access } = await homeListService.readAccessState(homeId, userId);
    if (mode !== 'shared' || !access.permissions.includes('home.edit')) {
      return res.status(403).json({ error: 'No permission to change home data' });
    }

    // Get the data entry
    const { data: entry, error: fetchError } = await supabaseAdmin
      .from('HomePrivateData')
      .select('created_by, home_id')
      .eq('id', dataId)
      .eq('home_id', homeId)
      .single();

    if (fetchError || !entry) {
      return res.status(404).json({ error: 'Data entry not found' });
    }

    // Check if user is creator or home owner
    if (entry.created_by !== userId && !access.isOwner) {
      return res.status(403).json({ error: 'Only the creator or home owner can delete this' });
    }

    const { error } = await supabaseAdmin
      .from('HomePrivateData')
      .delete()
      .eq('id', dataId)
      .eq('home_id', homeId);

    if (error) {
      logger.error('Error deleting private data', { error: error.message, dataId });
      return res.status(500).json({ error: 'Failed to delete private data' });
    }

    logger.info('Private data deleted', { homeId, dataId, userId });

    res.json({ message: 'Private data deleted successfully' });

  } catch (err) {
    logger.error('Private data delete error', { error: err.message });
    res.status(500).json({ error: 'Failed to delete private data' });
  }
});

/**
 * DELETE /api/homes/:id/public-data/:dataId
 * Delete public data entry (creator or owner only)
 */
router.delete('/:id/public-data/:dataId', verifyToken, async (req, res) => {
  res.set('Cache-Control', 'private, no-store');
  try {
    const { id: homeId, dataId } = req.params;
    const userId = req.user.id;

    // Attribution does not retain access after leaving a household. Check current
    // shared authority before looking up the record, including Home security state.
    const { mode, access } = await homeListService.readAccessState(homeId, userId);
    if (mode !== 'shared' || !access.permissions.includes('home.edit')) {
      return res.status(403).json({ error: 'No permission to change home data' });
    }

    // Get the data entry
    const { data: entry, error: fetchError } = await supabaseAdmin
      .from('HomePublicData')
      .select('created_by, home_id')
      .eq('id', dataId)
      .eq('home_id', homeId)
      .single();

    if (fetchError || !entry) {
      return res.status(404).json({ error: 'Data entry not found' });
    }

    // Check if user is creator or home owner
    if (entry.created_by !== userId && !access.isOwner) {
      return res.status(403).json({ error: 'Only the creator or home owner can delete this' });
    }

    const { error } = await supabaseAdmin
      .from('HomePublicData')
      .delete()
      .eq('id', dataId)
      .eq('home_id', homeId);

    if (error) {
      logger.error('Error deleting public data', { error: error.message, dataId });
      return res.status(500).json({ error: 'Failed to delete public data' });
    }

    logger.info('Public data deleted', { homeId, dataId, userId });

    res.json({ message: 'Public data deleted successfully' });

  } catch (err) {
    logger.error('Public data delete error', { error: err.message });
    res.status(500).json({ error: 'Failed to delete public data' });
  }
});

// ============================================================================
// HOME PROFILE ROUTES — Tasks, Issues, Bills, Packages, Events, etc.
// ============================================================================


// ============ HOME GIGS ============

/**
 * GET /api/homes/:id/gigs
 * Tasks the household posted from this Home (Gig.origin_home_id), newest
 * first. Drafts stay private to their poster, and so does what the poster
 * can still undo or asked one helper to do. The poster chooses
 * origin_home_id, so only tasks posted by someone who can access this Home
 * are listed.
 */
router.get('/:id/gigs', verifyToken, requireSharedHomeContent, async (req, res) => {
  if (Joi.string().uuid().validate(req.params.id).error) return res.status(400).json({ error: 'Invalid Home id' });
  try {
    const { id: homeId } = req.params;
    const access = await checkHomePermission(homeId, req.user.id, 'home.view');
    if (!access.hasAccess) return res.status(403).json({ error: 'No access to this home' });
    const limit = Math.min(Math.max(parseInt(req.query.limit, 10) || 20, 1), 50);
    const ofHome = (only) => only(supabaseAdmin
      .from('Gig')
      .select('id, title, status, price, category, scheduled_start, created_at, user_id, created_by')
      .eq('origin_home_id', homeId))
      .order('created_at', { ascending: false })
      .limit(200);
    const reads = await Promise.all([
      ofHome(openToAll),
      ofHome((query) => query.neq('status', 'draft').or(`user_id.eq.${req.user.id},created_by.eq.${req.user.id}`)),
    ]);
    const failed = reads.find((read) => read.error);
    if (failed) throw failed.error;
    const rows = [...new Map(reads.flatMap((read) => read.data || []).map((gig) => [gig.id, gig])).values()]
      .sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at));
    const posterOf = (gig) => gig.created_by || gig.user_id;
    const posters = [...new Set(rows.map(posterOf).filter(Boolean))];
    const household = new Set();
    await Promise.all(posters.map(async (posterId) => {
      if ((await checkHomePermission(homeId, posterId)).hasAccess) household.add(posterId);
    }));
    const gigs = rows.filter((gig) => household.has(posterOf(gig))).slice(0, limit)
      .map(({ id, title, status, price, category, scheduled_start, created_at }) => (
        { id, title, status, price, category, scheduled_start, created_at }));
    res.json({ gigs });
  } catch (err) {
    logger.error('Error fetching home gigs', { error: err.message, homeId: req.params.id });
    res.status(500).json({ error: 'Failed to fetch home tasks' });
  }
});

// ============ HOME NEARBY GIGS ============

/**
 * GET /api/homes/:id/nearby-gigs
 * Get gigs posted near this home address
 */
router.get('/:id/nearby-gigs', verifyToken, requireSharedHomeContent, async (req, res) => {
  try {
    const { id: homeId } = req.params;
    const userId = req.user.id;
    const { limit = 10, radius = 5000 } = req.query;

    // Check access to home
    const access = await checkHomePermission(homeId, userId);
    if (!access.hasAccess) return res.status(403).json({ error: 'No access to this home' });

    // Get home location
    const { data: home, error: homeError } = await supabaseAdmin
      .from('Home')
      .select('location')
      .eq('id', homeId)
      .single();

    if (homeError || !home) {
      return res.status(400).json({ error: 'Home location not found' });
    }
    // A Home without coordinates has no nearby tasks yet: an empty list, not an error.
    if (!home.location) return res.json({ gigs: [] });

    // Parse geography column (GeoJSON or WKT format)
    const coords = parsePostGISPoint(home.location);
    if (!coords) {
      return res.status(400).json({ error: 'Invalid home location' });
    }

    const { longitude, latitude } = coords;

    // Query nearby gigs using RPC function
    const { data: gigs, error } = await supabaseAdmin.rpc('find_gigs_nearby', {
      user_lat: latitude,
      user_lon: longitude,
      radius_meters: parseInt(radius) || 5000,
      gig_status: 'open'
    });

    if (error) {
      logger.error('Error fetching nearby gigs', { error: error.message, homeId });
      return res.status(500).json({ error: 'Failed to fetch nearby gigs' });
    }

    // Limit results
    const limitedGigs = (gigs || []).slice(0, parseInt(limit) || 10);

    res.json({ gigs: limitedGigs.map(withoutAccountPoster) });
  } catch (err) {
    logger.error('Nearby gigs fetch error', { error: err.message });
    res.status(500).json({ error: 'Failed to fetch nearby gigs' });
  }
});

// ============ HOME TASKS ============

// Open tasks read by due date (soonest first, undated last, then newest);
// done and canceled tasks newest-finished first. Clients show this order.
const FINISHED_TASK_STATUSES = new Set(['done', 'canceled']);
const taskTime = (value) => {
  const time = Date.parse(value || '');
  return Number.isFinite(time) ? time : null;
};
function compareHomeTasks(a, b) {
  const aFinished = FINISHED_TASK_STATUSES.has(a.status);
  const bFinished = FINISHED_TASK_STATUSES.has(b.status);
  if (aFinished !== bFinished) return aFinished ? 1 : -1;
  if (aFinished) {
    return (taskTime(b.completed_at) ?? taskTime(b.updated_at) ?? 0) - (taskTime(a.completed_at) ?? taskTime(a.updated_at) ?? 0);
  }
  const aDue = taskTime(a.due_at) ?? Infinity;
  const bDue = taskTime(b.due_at) ?? Infinity;
  if (aDue !== bDue) return aDue - bDue;
  return (taskTime(b.created_at) ?? 0) - (taskTime(a.created_at) ?? 0);
}

// Every task/calendar gateway uses the same locked database authorization.
function registerHomeRecordRoutes(path, kind) {
  router.get(`/:id/${path}`, verifyToken, async (req, res) => {
    try {
      if (kind === 'task') {
        res.set('Cache-Control', 'private, no-store');
        if (!requireExpectedSessionScope(req, res)) return;
      }
      const readCollection = kind === 'task' ? homeRecordService.listCollection : homeRecordService.list;
      const result = await readCollection({ homeId: req.params.id, actorId: req.user.id, kind,
        startAfter: kind === 'event' ? req.query.start_after || null : null,
        startBefore: kind === 'event' ? req.query.start_before || null : null });
      const records = kind === 'event'
        ? result.records.sort((a, b) => new Date(a.start_at) - new Date(b.start_at))
        : kind === 'task' ? [...result.records].sort(compareHomeTasks) : result.records;
      res.json({ [path]: records, collection_capabilities: { can_create: result.can_create }, ...(kind === 'task' ? {
        task_session: { ...getRequestSessionScope(req), home_id: req.params.id },
      } : {}) });
    } catch (error) { homeRecordService.sendError(res, error); }
  });
  router.post(`/:id/${path}`, verifyToken, async (req, res) => {
    try {
      const hasRequestId = kind === 'task' && req.body && Object.hasOwn(req.body, 'request_id');
      if (kind === 'task') {
        res.set('Cache-Control', 'private, no-store');
        if (!requireExpectedSessionScope(req, res, { required: !!hasRequestId })) return;
      }
      const payload = hasRequestId ? { ...req.body } : req.body;
      const requestId = hasRequestId ? payload.request_id : undefined;
      if (hasRequestId) delete payload.request_id;
      const result = await homeRecordService.mutate({ homeId: req.params.id, actorId: req.user.id,
        kind, action: 'create', payload, requestId });
      res.status(result.replayed ? 200 : 201).json({ [kind]: result.record, ...(hasRequestId ? {
        creation_receipt: result.creation_receipt, replayed: result.replayed,
        task_session: { ...getRequestSessionScope(req), home_id: req.params.id },
      } : {}) });
      // Assignment notices are persisted by the same protected task transaction.
      // The independent leased relay recovers them after a process interruption.
    } catch (error) { homeRecordService.sendError(res, error); }
  });
  router.get(`/:id/${path}/:recordId`, verifyToken, async (req, res) => {
    try {
      if (kind === 'task') {
        res.set('Cache-Control', 'private, no-store');
        if (!requireExpectedSessionScope(req, res)) return;
      }
      const result = await homeRecordService.list({ homeId: req.params.id, actorId: req.user.id,
        kind, recordId: req.params.recordId });
      res.json({ [kind]: result.records[0], ...(kind === 'event' ? { attendees: result.attendees } : { task_session: { ...getRequestSessionScope(req), home_id: req.params.id } }) });
    } catch (error) { homeRecordService.sendError(res, error); }
  });
  router.put(`/:id/${path}/:recordId`, verifyToken, async (req, res) => {
    try {
      if (kind === 'task' && !requireExpectedSessionScope(req, res)) return;
      const result = await homeRecordService.mutate({ homeId: req.params.id, actorId: req.user.id,
        kind, action: 'update', recordId: req.params.recordId, payload: req.body });
      if (kind === 'task' && result.task_completed === true && result.record.created_by
        && result.record.created_by !== req.user.id) {
        await require('../services/notificationService').notifyTaskCompleted({ creatorUserId: result.record.created_by,
          homeId: result.record.home_id, taskId: result.record.id, completedAt: result.record.completed_at,
          completedById: req.user.id });
      }
      res.json({ [kind]: result.record });
    } catch (error) { homeRecordService.sendError(res, error); }
  });
  router.delete(`/:id/${path}/:recordId`, verifyToken, async (req, res) => {
    try {
      if (kind === 'task' && !requireExpectedSessionScope(req, res)) return;
      await homeRecordService.mutate({ homeId: req.params.id, actorId: req.user.id,
        kind, action: 'delete', recordId: req.params.recordId });
      res.json({ message: kind === 'task' ? 'Task deleted' : 'Event deleted' });
    } catch (error) { homeRecordService.sendError(res, error); }
  });
}
registerHomeRecordRoutes('tasks', 'task');

const homeTaskGig = require('../services/homeTaskGigService');
router.get('/:id/tasks/:taskId/gig-publication', verifyToken, async (req, res) => {
  res.set('Cache-Control', 'private, no-store');
  if (!requireExpectedSessionScope(req, res)) return;
  try {
    const result = await homeTaskGig.read({ homeId: req.params.id, actorId: req.user.id, taskId: req.params.taskId });
    res.json({ ...result, task_session: { ...getRequestSessionScope(req), home_id: req.params.id } });
  } catch (error) { homeTaskGig.sendError(res, error); }
});

const homeTaskRecurrence = require('../services/homeTaskRecurrenceService');
router.get('/:id/tasks/:taskId/recurrence', verifyToken, async (req, res) => {
  res.set('Cache-Control', 'private, no-store');
  if (!requireExpectedSessionScope(req, res)) return;
  try {
    const result = await homeTaskRecurrence.read({ homeId: req.params.id, actorId: req.user.id, taskId: req.params.taskId });
    res.json({ ...result, task_session: { ...getRequestSessionScope(req), home_id: req.params.id } });
  } catch (error) { homeTaskRecurrence.sendError(res, error); }
});
router.post('/:id/tasks/:taskId/recurrence', verifyToken, async (req, res) => {
  res.set('Cache-Control', 'private, no-store');
  if (!requireExpectedSessionScope(req, res, { required: true })) return;
  try {
    const { request_id: requestId, ...command } = req.body || {};
    const result = await homeTaskRecurrence.change({ homeId: req.params.id, actorId: req.user.id,
      taskId: req.params.taskId, requestId, command });
    res.json({ ...result, task_session: { ...getRequestSessionScope(req), home_id: req.params.id } });
  } catch (error) { homeTaskRecurrence.sendError(res, error); }
});


// These legacy content routes still apply their own resource permissions below.
// Membership alone must not reopen content after a Home is frozen, disputed,
// archived or merged (or the actor's ownership has been revoked).
async function requireSharedHomeContent(req, res, next) {
  res.set('Cache-Control', 'private, no-store');
  if (Joi.string().uuid().validate(req.params.id).error) return res.status(400).json({ error: 'Invalid Home id' });
  try {
    const current = await homeListService.readAccessState(req.params.id, req.user.id);
    if (current.mode !== 'shared') {
      return res.status(403).json({ error: 'No access to this home' });
    }
    return next();
  } catch (error) {
    if (await homeListService.homeDeleted(error, req.params.id)) {
      return res.status(403).json({ error: 'No access to this home' });
    }
    return homeListService.sendError(res, error);
  }
}

// ============ HOME ISSUES ============

/**
 * GET /api/homes/:id/issues
 */
router.get('/:id/issues', verifyToken, requireSharedHomeContent, async (req, res) => {
  res.set('Cache-Control', 'private, no-store');
  if (Joi.string().uuid().validate(req.params.id).error) return res.status(400).json({ error: 'Invalid Home id' });
  const dashboardService = require('../services/homeDashboardService');
  try {
    const records = await dashboardService.readResource({ homeId: req.params.id, actorId: req.user.id,
      kind: 'issues', status: req.query.status, severity: req.query.severity });
    return res.json({ issues: records });
  } catch (error) { return dashboardService.sendError(res, error); }
});

/**
 * POST /api/homes/:id/issues
 */
router.post('/:id/issues', verifyToken, requireSharedHomeContent, async (req, res) => {
  try {
    const { id: homeId } = req.params;
    const userId = req.user.id;

    const access = await checkHomePermission(homeId, userId);
    if (!access.hasAccess) return res.status(403).json({ error: 'No access to this home' });
    // Same grant as the web/native Report Issue controls; a view-only member is refused here, not only in the UI.
    if (!['maintenance.edit', 'maintenance.manage'].some(permission => access.permissions.includes(permission))) {
      return res.status(403).json({ error: 'Insufficient permissions to report issues' });
    }

    const { title, description, severity, photos, estimated_cost, details, clientRequestId } = req.body;

    if (!title) return res.status(400).json({ error: 'title is required' });
    if (clientRequestId != null && Joi.string().uuid().validate(clientRequestId).error) {
      return res.status(400).json({ error: 'Invalid issue request' });
    }

    // One unchanged actor/Home command reuses the existing primary key.
    const issueId = clientRequestId == null ? null : crypto.createHash('sha256')
      .update('pantopus:home-issue:v1:' + homeId.toLowerCase() + ':' + userId.toLowerCase() + ':' + clientRequestId.toLowerCase())
      .digest('hex').slice(0, 32);
    const row = {
      ...(issueId ? { id: issueId } : {}),
      home_id: homeId,
      title,
      description: description || null,
      severity: severity || 'medium',
      reported_by: userId,
      photos: photos || [],
      estimated_cost: estimated_cost ?? null,
      details: details || {},
    };
    const readRetry = async () => {
      const { data, error } = await supabaseAdmin.from('HomeIssue').select('*').eq('id', issueId).maybeSingle();
      if (error) throw error;
      return data;
    };
    const acknowledgeRetry = (existing) => {
      const { isDeepStrictEqual } = require('node:util');
      if (existing.home_id !== homeId.toLowerCase() || existing.reported_by !== userId.toLowerCase() ||
          existing.title !== row.title || existing.description !== row.description || existing.severity !== row.severity ||
          !isDeepStrictEqual(existing.photos, row.photos) || !isDeepStrictEqual(existing.details, row.details) ||
          (existing.estimated_cost == null ? null : Number(existing.estimated_cost)) !==
            (row.estimated_cost == null ? null : Number(row.estimated_cost)) || existing.status !== 'open') {
        return res.status(409).json({ error: 'This issue request no longer matches the original report. Start a new report for different details.' });
      }
      return res.status(201).json({ issue: existing });
    };
    if (issueId) {
      const existing = await readRetry();
      if (existing) return acknowledgeRetry(existing);
    }
    const insert = issueId
      ? supabaseAdmin.from('HomeIssue').upsert(row, { onConflict: 'id', ignoreDuplicates: true })
      : supabaseAdmin.from('HomeIssue').insert(row);
    const { data, error } = await insert.select().maybeSingle();

    if (error) {
      logger.error('Error creating home issue', { error: error.message, homeId });
      return res.status(500).json({ error: 'Failed to create issue' });
    }
    if (!data && issueId) {
      const existing = await readRetry();
      if (existing) return acknowledgeRetry(existing);
    }
    if (!data) return res.status(500).json({ error: 'Failed to create issue' });

    res.status(201).json({ issue: data });
  } catch (err) {
    logger.error('Issue creation error', { error: err.message });
    res.status(500).json({ error: 'Failed to create issue' });
  }
});

/**
 * PUT /api/homes/:id/issues/:issueId
 */
router.put('/:id/issues/:issueId', verifyToken, requireSharedHomeContent, async (req, res) => {
  try {
    const { id: homeId, issueId } = req.params;
    const userId = req.user.id;

    const access = await checkHomePermission(homeId, userId);
    // Whoever manages the home's maintenance can update its issues, as can home editors.
    if (!access.hasAccess || !['home.edit', 'maintenance.manage'].some(permission => access.permissions.includes(permission))) {
      return res.status(403).json({ error: 'No permission to manage issues' });
    }

    const allowed = ['title', 'description', 'status', 'severity', 'assigned_vendor_id', 'estimated_cost', 'photos', 'secret_fixes', 'linked_gig_id', 'resolved_at', 'details'];
    const updates = {};
    for (const key of allowed) {
      if (req.body[key] !== undefined) updates[key] = req.body[key];
    }
    if (updates.status === 'resolved' && !updates.resolved_at) {
      updates.resolved_at = new Date().toISOString();
    }
    updates.updated_at = new Date().toISOString();

    const { data, error } = await supabaseAdmin
      .from('HomeIssue')
      .update(updates)
      .eq('id', issueId)
      .eq('home_id', homeId)
      .select()
      .single();

    if (error) {
      logger.error('Error updating home issue', { error: error.message, issueId });
      return res.status(500).json({ error: 'Failed to update issue' });
    }

    res.json({ issue: data });
  } catch (err) {
    logger.error('Issue update error', { error: err.message });
    res.status(500).json({ error: 'Failed to update issue' });
  }
});


// ============ HOME BILLS ============

/**
 * GET /api/homes/:id/bills
 */
router.get('/:id/bills', verifyToken, requireSharedHomeContent, async (req, res) => {
  try {
    const { id: homeId } = req.params;
    const userId = req.user.id;
    const { status } = req.query;

    const access = await checkHomePermission(homeId, userId, 'finance.view');
    if (!access.hasAccess) return res.status(403).json({ error: 'No access to this home' });

    let query = supabaseAdmin
      .from('HomeBill')
      .select('*')
      .eq('home_id', homeId)
      .order('due_date', { ascending: true });

    if (status) query = query.eq('status', status);

    const { data, error } = await query;
    if (error) {
      logger.error('Error fetching home bills', { error: error.message, homeId });
      return res.status(500).json({ error: 'Failed to fetch bills' });
    }

    res.json({ bills: data || [] });
  } catch (err) {
    logger.error('Bills fetch error', { error: err.message });
    res.status(500).json({ error: 'Failed to fetch bills' });
  }
});

/**
 * POST /api/homes/:id/bills
 */
router.post('/:id/bills', verifyToken, requireSharedHomeContent, async (req, res) => {
  try {
    const { id: homeId } = req.params;
    const userId = req.user.id;

    const access = await checkHomePermission(homeId, userId, 'can_manage_finance');
    if (!access.hasAccess) return res.status(403).json({ error: 'No permission to manage finances' });

    const { bill_type, provider_name, amount, currency, period_start, period_end, due_date, details } = req.body;

    if (!bill_type || amount == null) {
      return res.status(400).json({ error: 'bill_type and amount are required' });
    }

    const { data, error } = await supabaseAdmin
      .from('HomeBill')
      .insert({
        home_id: homeId,
        bill_type,
        provider_name: provider_name || null,
        amount,
        currency: currency || 'USD',
        period_start: period_start || null,
        period_end: period_end || null,
        due_date: due_date || null,
        details: details || {},
        created_by: userId,
      })
      .select()
      .single();

    if (error) {
      logger.error('Error creating home bill', { error: error.message, homeId });
      return res.status(500).json({ error: 'Failed to create bill' });
    }

    res.status(201).json({ bill: data });
  } catch (err) {
    logger.error('Bill creation error', { error: err.message });
    res.status(500).json({ error: 'Failed to create bill' });
  }
});

/**
 * PUT /api/homes/:id/bills/:billId
 */
router.put('/:id/bills/:billId', verifyToken, requireSharedHomeContent, async (req, res) => {
  try {
    const { id: homeId, billId } = req.params;
    const userId = req.user.id;

    const access = await checkHomePermission(homeId, userId, 'can_manage_finance');
    if (!access.hasAccess) return res.status(403).json({ error: 'No permission to manage finances' });

    const allowed = [
      'bill_type', 'provider_name', 'amount', 'currency',
      'period_start', 'period_end', 'due_date', 'status',
      'paid_at', 'paid_by', 'details',
    ];
    const updates = {};
    for (const key of allowed) {
      if (req.body[key] !== undefined) updates[key] = req.body[key];
    }
    // Clients that send their own paid_at still need the payer recorded.
    if (updates.status === 'paid') {
      if (!updates.paid_at) updates.paid_at = new Date().toISOString();
      if (!updates.paid_by) updates.paid_by = userId;
    }
    updates.updated_at = new Date().toISOString();

    const { data, error } = await supabaseAdmin
      .from('HomeBill')
      .update(updates)
      .eq('id', billId)
      .eq('home_id', homeId)
      .select()
      .single();

    if (error) {
      logger.error('Error updating home bill', { error: error.message, billId });
      return res.status(500).json({ error: 'Failed to update bill' });
    }

    res.json({ bill: data });
  } catch (err) {
    logger.error('Bill update error', { error: err.message });
    res.status(500).json({ error: 'Failed to update bill' });
  }
});

/**
 * GET /api/homes/:id/bills/:billId/splits
 */
router.get('/:id/bills/:billId/splits', verifyToken, requireSharedHomeContent, async (req, res) => {
  try {
    const { id: homeId, billId } = req.params;
    const userId = req.user.id;

    const access = await checkHomePermission(homeId, userId, 'finance.view');
    if (!access.hasAccess) return res.status(403).json({ error: 'No access to this home' });

    // Verify bill belongs to home
    const { data: bill } = await supabaseAdmin
      .from('HomeBill')
      .select('id')
      .eq('id', billId)
      .eq('home_id', homeId)
      .single();

    if (!bill) return res.status(404).json({ error: 'Bill not found' });

    const { data, error } = await supabaseAdmin
      .from('HomeBillSplit')
      .select(`
        *,
        user:user_id (
          id, username, name, profile_picture_url
        )
      `)
      .eq('bill_id', billId);

    if (error) {
      logger.error('Error fetching bill splits', { error: error.message, billId });
      return res.status(500).json({ error: 'Failed to fetch bill splits' });
    }

    // Each member goes by the Local Profile they show neighbors (services/chatPeople.js).
    const people = await loadChatPeople((data || []).map(split => split.user?.id));
    res.json({ splits: (data || []).map(split => ({ ...split, user: chatPersonRow(split.user, people) })) });
  } catch (err) {
    logger.error('Bill splits fetch error', { error: err.message });
    res.status(500).json({ error: 'Failed to fetch bill splits' });
  }
});


// ============ HOME MAINTENANCE ============
//
// T6.3b / P10 — Per-home maintenance log. The `HomeMaintenanceLog`
// table was extended in migration `151_home_maintenance_tasks.sql`
// with `task / vendor / recurrence / due_date / status / updated_at /
// created_by` so the new design's forward-looking task list works
// alongside the historical "I performed this" log.
//
// Authz: list/get requires `maintenance.view`; create/update/delete require
// `home.edit` or `maintenance.manage` (managers, admins and owners).

const MAINTENANCE_STATUS_VALUES = new Set([
  'scheduled', 'in_progress', 'completed', 'cancelled'
]);
const MAINTENANCE_RECURRENCE_VALUES = new Set([
  'one_time', 'weekly', 'monthly', 'quarterly', 'yearly'
]);
const MAINTENANCE_CATEGORY_VALUES = new Set([
  'hvac', 'plumbing', 'electrical', 'roof', 'gutter', 'appliance', 'pest',
  'landscape', 'cleaning', 'painting', 'safety', 'chimney', 'generic'
]);
const maintenanceCostSchema = Joi.number().min(0).max(9999999999.99)
  .precision(2).strict().allow(null).optional();

// `access` is the route's own current read (maintenance.view or can_manage_maintenance). It
// carries the viewer's full effective permissions, so docs.view needs no second read.
async function visibleMaintenanceDocuments(homeId, userId, access, documentIds) {
  const ids = [...new Set(documentIds.filter(Boolean))];
  if (!ids.length || !access.permissions?.includes('docs.view')) return new Set();
  const unavailable = () => Object.assign(new Error('Document access could not be checked. Please retry.'), { statusCode: 503 });
  const visibility = await homeDocumentVisibilities(homeId, userId, access);
  if (visibility.readFailed) throw unavailable();
  const { data, error } = await supabaseAdmin.from('HomeDocument').select('id')
    .eq('home_id', homeId).in('id', ids).in('visibility', visibility.allowed);
  if (error) throw unavailable();
  return new Set((data || []).map(document => document.id));
}

async function validateMaintenanceDocument(homeId, userId, access, documentId) {
  if (Joi.string().uuid().allow(null).optional().validate(documentId).error) {
    throw Object.assign(new Error('Invalid maintenance document.'), { statusCode: 400 });
  }
  if (documentId == null) return documentId;
  const id = documentId.toLowerCase();
  if (!(await visibleMaintenanceDocuments(homeId, userId, access, [id])).has(id)) {
    throw Object.assign(new Error('Document not found or unavailable for this home.'), { statusCode: 404 });
  }
  return id;
}

// Maintenance permission does not grant document permission. Resolve references
// in one batch, without exposing restricted document IDs or their storage paths.
async function serializeMaintenance(homeId, userId, access, tasks) {
  const visible = await visibleMaintenanceDocuments(homeId, userId, access, tasks.map(task => task.document_id));
  return tasks.map(task => task.document_id && !visible.has(task.document_id) ? { ...task, document_id: null } : task);
}

/**
 * GET /api/homes/:id/maintenance
 *
 * Returns every maintenance task for a home, newest-due first when a
 * `due_date` exists and falling back to `performed_at` for historical
 * rows. The Scheduled / Completed / All client-side tabs filter by
 * `status` (Scheduled = `scheduled|in_progress`).
 */
router.get('/:id/maintenance', verifyToken, requireSharedHomeContent, async (req, res) => {
  res.set('Cache-Control', 'private, no-store');
  try {
    const { id: homeId } = req.params;
    const userId = req.user.id;
    const { status } = req.query;

    const access = await checkHomePermission(homeId, userId, 'maintenance.view');
    if (!access.hasAccess) return res.status(403).json({ error: 'No access to this home' });

    // Upcoming work by due date, soonest first. Logged work usually has no due date, so among
    // those the newest comes first, which is the order the Completed tab reads in.
    let query = supabaseAdmin
      .from('HomeMaintenanceLog')
      .select('*')
      .eq('home_id', homeId)
      .order('due_date', { ascending: true, nullsFirst: false })
      .order('performed_at', { ascending: false, nullsFirst: false })
      .order('created_at', { ascending: false });

    if (status) {
      if (!MAINTENANCE_STATUS_VALUES.has(status)) {
        return res.status(400).json({ error: 'Invalid status filter' });
      }
      query = query.eq('status', status);
    }

    const { data, error } = await query;
    if (error) {
      logger.error('Error fetching home maintenance', { error: error.message, homeId });
      return res.status(500).json({ error: 'Failed to fetch maintenance' });
    }

    res.json({ tasks: await serializeMaintenance(homeId, userId, access, data || []) });
  } catch (err) {
    logger.error('Maintenance fetch error', { error: err.message });
    if (err.statusCode) return res.status(err.statusCode).json({ error: err.message });
    res.status(500).json({ error: 'Failed to fetch maintenance' });
  }
});

/**
 * POST /api/homes/:id/maintenance
 *
 * Body: { task, vendor?, cost?, recurrence?, due_date?, status?, performed_at?, notes?, document_id? }.
 *  - `task` is required (non-empty); everything else is optional.
 *  - `status` defaults to `scheduled`; `recurrence` defaults to `one_time`.
 */
router.post('/:id/maintenance', verifyToken, requireSharedHomeContent, async (req, res) => {
  try {
    const { id: homeId } = req.params;
    const userId = req.user.id;

    const access = await checkHomePermission(homeId, userId, 'can_manage_maintenance');
    if (!access.hasAccess) return res.status(403).json({ error: 'No permission to manage maintenance' });

    const { task, vendor, cost, recurrence, due_date, status, performed_at, notes, category, performer_contact, document_id, clientRequestId } = req.body || {};
    if (maintenanceCostSchema.validate(cost).error) {
      return res.status(400).json({ error: 'Cost must be a non-negative amount below $10 billion, with at most two decimal places.' });
    }
    if (Joi.string().max(4000).allow('', null).optional().validate(notes).error) {
      return res.status(400).json({ error: 'Notes must be text up to 4000 characters' });
    }
    if (category !== undefined && category !== null && !MAINTENANCE_CATEGORY_VALUES.has(category)) {
      return res.status(400).json({ error: 'Invalid maintenance category' });
    }
    if (Joi.string().max(4000).allow('', null).optional().validate(performer_contact).error) {
      return res.status(400).json({ error: 'Contact must be text up to 4000 characters' });
    }

    if (!task || typeof task !== 'string' || !task.trim()) {
      return res.status(400).json({ error: 'task is required' });
    }
    if (status && !MAINTENANCE_STATUS_VALUES.has(status)) {
      return res.status(400).json({ error: 'Invalid status' });
    }
    if (recurrence && !MAINTENANCE_RECURRENCE_VALUES.has(recurrence)) {
      return res.status(400).json({ error: 'Invalid recurrence' });
    }
    if (performed_at !== undefined
      && (typeof performed_at !== 'string' || !Number.isFinite(Date.parse(performed_at)))) {
      return res.status(400).json({ error: 'Invalid completion date' });
    }
    if (clientRequestId != null && Joi.string().uuid().validate(clientRequestId).error) {
      return res.status(400).json({ error: 'Invalid maintenance request' });
    }
    const documentId = await validateMaintenanceDocument(homeId, userId, access, document_id);

    const logId = clientRequestId == null ? null : crypto.createHash('sha256')
      .update('pantopus:maintenance-log:v1:' + homeId.toLowerCase() + ':' + userId.toLowerCase() + ':' + clientRequestId.toLowerCase())
      .digest('hex').slice(0, 32);
    const row = {
      ...(logId ? { id: logId } : {}),
      home_id: homeId,
      task: task.trim(),
      vendor: vendor || null,
      cost: cost == null ? null : cost,
      recurrence: recurrence || 'one_time',
      due_date: due_date || null,
      ...(performed_at !== undefined ? { performed_at: new Date(performed_at).toISOString() } : {}),
      notes: typeof notes === 'string' ? notes.trim() || null : null,
      category: category ?? null,
      performer_contact: typeof performer_contact === 'string' ? performer_contact.trim() || null : null,
      document_id: documentId ?? null,
      status: status || 'scheduled',
      created_by: userId,
    };
    const readRetry = async () => {
      const { data, error } = await supabaseAdmin.from('HomeMaintenanceLog').select('*').eq('id', logId).maybeSingle();
      if (error) throw error;
      return data;
    };
    const acknowledgeRetry = async (existing) => {
      if (existing.home_id !== homeId.toLowerCase() || existing.created_by !== userId.toLowerCase() || existing.gig_id != null ||
          existing.task !== row.task || existing.vendor !== row.vendor || existing.recurrence !== row.recurrence ||
          (notes !== undefined && (existing.notes ?? null) !== row.notes) ||
          (category !== undefined && (existing.category ?? null) !== row.category) ||
          (performer_contact !== undefined && (existing.performer_contact ?? null) !== row.performer_contact) ||
          (existing.document_id ?? null) !== row.document_id ||
          existing.status !== row.status || (existing.cost == null ? null : Number(existing.cost)) !==
            (row.cost == null ? null : Number(row.cost)) ||
          (existing.due_date == null ? null : Date.parse(existing.due_date)) !==
            (row.due_date == null ? null : Date.parse(row.due_date)) ||
          (row.performed_at !== undefined && Date.parse(existing.performed_at) !== Date.parse(row.performed_at))) {
        return res.status(409).json({ error: 'This maintenance request no longer matches the saved entry. Start a new entry for different details.' });
      }
      return res.status(201).json({ task: (await serializeMaintenance(homeId, userId, access, [existing]))[0] });
    };
    if (logId) {
      const existing = await readRetry();
      if (existing) return await acknowledgeRetry(existing);
    }
    const insert = logId
      ? supabaseAdmin.from('HomeMaintenanceLog').upsert(row, { onConflict: 'id', ignoreDuplicates: true })
      : supabaseAdmin.from('HomeMaintenanceLog').insert(row);
    const { data, error } = await insert.select().maybeSingle();

    if (error) {
      if (error.code === '23503' && documentId) return res.status(409).json({ error: 'The document changed. Reload it before saving.' });
      logger.error('Error creating maintenance task', { error: error.message, homeId });
      return res.status(500).json({ error: 'Failed to create maintenance task' });
    }
    if (!data && logId) {
      const existing = await readRetry();
      if (existing) return await acknowledgeRetry(existing);
    }
    if (!data) return res.status(500).json({ error: 'Failed to create maintenance task' });

    res.status(201).json({ task: data });
  } catch (err) {
    logger.error('Maintenance create error', { error: err.message });
    if (err.statusCode) return res.status(err.statusCode).json({ error: err.message });
    res.status(500).json({ error: 'Failed to create maintenance task' });
  }
});

/**
 * PUT /api/homes/:id/maintenance/:taskId
 *
 * Whitelisted patch — only the design-spec fields are accepted, plus
 * `updated_at` always refreshed. Auto-stamps `performed_at` +
 * `performed_by` when the row flips to `completed` (so the historical
 * `HomeMaintenanceLog` interpretation stays consistent).
 */
router.put('/:id/maintenance/:taskId', verifyToken, requireSharedHomeContent, async (req, res) => {
  try {
    const { id: homeId, taskId } = req.params;
    const userId = req.user.id;

    const access = await checkHomePermission(homeId, userId, 'can_manage_maintenance');
    if (!access.hasAccess) return res.status(403).json({ error: 'No permission to manage maintenance' });

    const { data: current, error: readError } = await supabaseAdmin.from('HomeMaintenanceLog')
      .select('*').eq('id', taskId).eq('home_id', homeId).maybeSingle();
    if (readError) return res.status(503).json({ error: 'Maintenance could not be checked. Please retry.' });
    if (!current) return res.status(404).json({ error: 'Maintenance task not found' });

    const allowed = ['task', 'vendor', 'cost', 'recurrence', 'due_date', 'status', 'performed_at', 'notes', 'category', 'performer_contact', 'document_id'];
    const updates = {};
    for (const key of allowed) {
      if (req.body && req.body[key] !== undefined) updates[key] = req.body[key];
    }
    if (updates.document_id !== undefined) {
      updates.document_id = await validateMaintenanceDocument(homeId, userId, access, updates.document_id);
    }

    if (maintenanceCostSchema.validate(updates.cost).error) {
      return res.status(400).json({ error: 'Cost must be a non-negative amount below $10 billion, with at most two decimal places.' });
    }

    if (Joi.string().max(4000).allow('', null).optional().validate(updates.notes).error) {
      return res.status(400).json({ error: 'Notes must be text up to 4000 characters' });
    }
    if (updates.notes !== undefined) {
      updates.notes = typeof updates.notes === 'string' ? updates.notes.trim() || null : null;
    }
    if (updates.category !== undefined && updates.category !== null && !MAINTENANCE_CATEGORY_VALUES.has(updates.category)) {
      return res.status(400).json({ error: 'Invalid maintenance category' });
    }
    if (Joi.string().max(4000).allow('', null).optional().validate(updates.performer_contact).error) {
      return res.status(400).json({ error: 'Contact must be text up to 4000 characters' });
    }
    if (updates.performer_contact !== undefined) {
      updates.performer_contact = typeof updates.performer_contact === 'string' ? updates.performer_contact.trim() || null : null;
    }

    if (updates.status && !MAINTENANCE_STATUS_VALUES.has(updates.status)) {
      return res.status(400).json({ error: 'Invalid status' });
    }
    if (updates.recurrence && !MAINTENANCE_RECURRENCE_VALUES.has(updates.recurrence)) {
      return res.status(400).json({ error: 'Invalid recurrence' });
    }

    if (updates.performed_at !== undefined
      && (typeof updates.performed_at !== 'string' || !Number.isFinite(Date.parse(updates.performed_at)))) {
      return res.status(400).json({ error: 'Invalid completion date' });
    }
    if (current.gig_id && updates.performed_at !== undefined) {
      return res.status(409).json({ error: 'The completion date of Gig work comes from its completion record.' });
    }
    if (updates.performed_at !== undefined) {
      updates.performed_at = new Date(updates.performed_at).toISOString();
    }

    if (current.gig_id && updates.cost !== undefined
      && (updates.cost == null ? null : Number(updates.cost)) !== (current.cost == null ? null : Number(current.cost))) {
      return res.status(409).json({ error: 'The cost of completed Gig work comes from its payment record.' });
    }
    // A saved completion retry and edits to automatic Gig history keep the
    // original performer/time. Only a manual task's first completion stamps them.
    if (updates.status === 'completed' && current.status !== 'completed' && !current.gig_id) {
      updates.performed_at = updates.performed_at ?? new Date().toISOString();
      updates.performed_by = userId;
    }

    updates.updated_at = new Date().toISOString();

    // Check an unchanged receipt before saving too, so an unrelated edit never
    // returns a document reference the editor can no longer view. Omission keeps
    // the stored link; only an explicit null detaches it, without deleting bytes.
    const visibleDocuments = updates.document_id === undefined
      ? await visibleMaintenanceDocuments(homeId, userId, access, [current.document_id])
      : new Set([updates.document_id]);

    const { data, error } = await supabaseAdmin
      .from('HomeMaintenanceLog')
      .update(updates)
      .eq('id', taskId)
      .eq('home_id', homeId)
      .eq('status', current.status)
      .eq('updated_at', current.updated_at)
      .select()
      .maybeSingle();

    if (error) {
      if (error.code === '23503' && updates.document_id) return res.status(409).json({ error: 'The document changed. Reload it before saving.' });
      logger.error('Error updating maintenance task', { error: error.message, taskId });
      return res.status(500).json({ error: 'Failed to update maintenance task' });
    }
    if (!data) return res.status(409).json({ error: 'Maintenance changed. Reload it before saving.' });

    res.json({ task: data.document_id && !visibleDocuments.has(data.document_id) ? { ...data, document_id: null } : data });
  } catch (err) {
    logger.error('Maintenance update error', { error: err.message });
    if (err.statusCode) return res.status(err.statusCode).json({ error: err.message });
    res.status(500).json({ error: 'Failed to update maintenance task' });
  }
});

/**
 * DELETE /api/homes/:id/maintenance/:taskId
 *
 * Hard-delete. Bills used soft-delete (`status='cancelled'`) because
 * splits + audit reasons; maintenance has no downstream constraints,
 * so hard-delete is fine. Web/mobile clients can still opt to mark
 * `status='cancelled'` via PUT for soft-cancel UX.
 */
router.delete('/:id/maintenance/:taskId', verifyToken, requireSharedHomeContent, async (req, res) => {
  try {
    const { id: homeId, taskId } = req.params;
    const userId = req.user.id;

    const access = await checkHomePermission(homeId, userId, 'can_manage_maintenance');
    if (!access.hasAccess) return res.status(403).json({ error: 'No permission to manage maintenance' });

    const { error } = await supabaseAdmin
      .from('HomeMaintenanceLog')
      .delete()
      .eq('id', taskId)
      .eq('home_id', homeId);

    if (error) {
      logger.error('Error deleting maintenance task', { error: error.message, taskId });
      return res.status(500).json({ error: 'Failed to delete maintenance task' });
    }

    res.status(204).end();
  } catch (err) {
    logger.error('Maintenance delete error', { error: err.message });
    res.status(500).json({ error: 'Failed to delete maintenance task' });
  }
});


// ============ HOME PACKAGES ============

/**
 * GET /api/homes/:id/packages
 */
router.get('/:id/packages', verifyToken, requireSharedHomeContent, async (req, res) => {
  res.set('Cache-Control', 'private, no-store');
  if (Joi.string().uuid().validate(req.params.id).error) return res.status(400).json({ error: 'Invalid Home id' });
  const dashboardService = require('../services/homeDashboardService');
  try {
    const records = await dashboardService.readResource({ homeId: req.params.id, actorId: req.user.id,
      kind: 'packages', status: req.query.status, severity: req.query.severity });
    return res.json({ packages: records });
  } catch (error) { return dashboardService.sendError(res, error); }
});

/**
 * POST /api/homes/:id/packages
 */
router.post('/:id/packages', verifyToken, requireSharedHomeContent, async (req, res) => {
  try {
    const { id: homeId } = req.params;
    const userId = req.user.id;

    const access = await checkHomePermission(homeId, userId);
    if (!access.hasAccess) return res.status(403).json({ error: 'No access to this home' });
    // Same grant as the HomePackage insert policy and the web Track Package control.
    if (!['packages.edit', 'packages.manage'].some(permission => access.permissions.includes(permission))) {
      return res.status(403).json({ error: 'Insufficient permissions to track packages' });
    }

    const { carrier, tracking_number, vendor_name, description, delivery_instructions, expected_at } = req.body;

    const { data, error } = await supabaseAdmin
      .from('HomePackage')
      .insert({
        home_id: homeId,
        carrier: carrier || null,
        tracking_number: tracking_number || null,
        vendor_name: vendor_name || null,
        description: description || null,
        delivery_instructions: delivery_instructions || null,
        expected_at: expected_at || null,
        created_by: userId,
      })
      .select()
      .single();

    if (error) {
      logger.error('Error creating home package', { error: error.message, homeId });
      return res.status(500).json({ error: 'Failed to create package' });
    }

    res.status(201).json({ package: data });
  } catch (err) {
    logger.error('Package creation error', { error: err.message });
    res.status(500).json({ error: 'Failed to create package' });
  }
});

/**
 * PUT /api/homes/:id/packages/:packageId
 */
router.put('/:id/packages/:packageId', verifyToken, requireSharedHomeContent, async (req, res) => {
  try {
    const { id: homeId, packageId } = req.params;
    const userId = req.user.id;

    const access = await checkHomePermission(homeId, userId);
    if (!access.hasAccess) return res.status(403).json({ error: 'No access to this home' });
    // Same grant as the HomePackage update policy: packages.manage edits any
    // package in the home; packages.edit only the actor's own packages.
    const canManage = access.permissions.includes('packages.manage');
    if (!canManage && !access.permissions.includes('packages.edit')) {
      return res.status(403).json({ error: 'Insufficient permissions to edit packages' });
    }
    const { data: existing, error: readError } = await supabaseAdmin
      .from('HomePackage')
      .select('id, created_by')
      .eq('id', packageId)
      .eq('home_id', homeId)
      .maybeSingle();
    if (readError) {
      logger.error('Error reading home package', { error: readError.message, packageId });
      return res.status(500).json({ error: 'Failed to update package' });
    }
    if (!existing) return res.status(404).json({ error: 'Package not found' });
    if (!canManage && existing.created_by !== userId) {
      return res.status(403).json({ error: 'You can only edit packages you added' });
    }

    // vendor_name is accepted on create and edited by every client's package editor.
    const allowed = ['status', 'delivered_at', 'picked_up_by', 'carrier', 'tracking_number', 'vendor_name', 'description', 'delivery_instructions', 'expected_at'];
    // Mirrors HomePackage_status_chk so an unsupported status is a 400, not a 500.
    const statuses = ['expected', 'in_transit', 'out_for_delivery', 'delivered', 'picked_up', 'lost', 'returned'];
    if (req.body.status !== undefined && !statuses.includes(req.body.status)) {
      return res.status(400).json({ error: 'Invalid package status' });
    }
    const updates = {};
    for (const key of allowed) {
      if (req.body[key] !== undefined) updates[key] = req.body[key];
    }
    if (updates.status === 'delivered' && !updates.delivered_at) {
      updates.delivered_at = new Date().toISOString();
    }
    if (updates.status === 'picked_up' && !updates.picked_up_by) {
      updates.picked_up_by = userId;
    }
    // A package moved back before delivery is no longer delivered or picked up;
    // keep the row truthful unless the caller set those fields explicitly.
    if (['expected', 'in_transit', 'out_for_delivery'].includes(updates.status)) {
      if (req.body.delivered_at === undefined) updates.delivered_at = null;
      if (req.body.picked_up_by === undefined) updates.picked_up_by = null;
    }
    updates.updated_at = new Date().toISOString();

    const { data, error } = await supabaseAdmin
      .from('HomePackage')
      .update(updates)
      .eq('id', packageId)
      .eq('home_id', homeId)
      .select()
      .single();

    if (error) {
      logger.error('Error updating home package', { error: error.message, packageId });
      return res.status(500).json({ error: 'Failed to update package' });
    }

    res.json({ package: data });
  } catch (err) {
    logger.error('Package update error', { error: err.message });
    res.status(500).json({ error: 'Failed to update package' });
  }
});


// ============ HOME CALENDAR EVENTS ============

registerHomeRecordRoutes('events', 'event');
router.post('/:id/events/:eventId/rsvp', verifyToken, async (req, res) => {
  try {
    const result = await homeRecordService.mutate({ homeId: req.params.id, actorId: req.user.id,
      kind: 'event', action: 'rsvp', recordId: req.params.eventId, payload: req.body });
    res.json({ attendee: result.attendee });
  } catch (error) { homeRecordService.sendError(res, error); }
});


// ============ HOME DOCUMENTS ============

const createHomeDocumentSchema = Joi.object({
  doc_type: Joi.string().valid(...HOME_DOCUMENT_TYPES).required(),
  title: Joi.string().trim().min(1).max(255).required(),
  visibility: Joi.string().valid(...HOME_DOCUMENT_VISIBILITIES).default('members'),
  // File attachments are created by the authenticated multipart route, which
  // owns the storage path and verifies bytes. Metadata cannot attach a raw key.
  file_id: Joi.any().valid(null),
  storage_bucket: Joi.any().valid(null, ''),
  storage_path: Joi.any().valid(null, ''),
  mime_type: Joi.string().max(255).allow(null, ''),
  size_bytes: Joi.number().integer().min(0).allow(null),
  details: Joi.object().custom((value, helpers) => {
    if (Object.keys(value).some(key => key.startsWith('upload_') || ['storage_contract', 'preview_url', 'original_filename'].includes(key))) {
      return helpers.error('any.invalid');
    }
    return value;
  }).default({}),
});

/**
 * GET /api/homes/:id/documents
 */
router.get('/:id/documents', verifyToken, async (req, res) => {
  try {
    const { id: homeId } = req.params;
    const userId = req.user.id;

    const access = await checkHomePermission(homeId, userId, 'docs.view');
    if (access.readFailed) return res.status(503).json({ error: 'Could not check home access. Try again.' });
    if (!access.hasAccess) return res.status(403).json({ error: 'No access to this home' });

    const visibility = await homeDocumentVisibilities(homeId, userId, access);
    if (visibility.readFailed) return res.status(503).json({ error: 'Could not check document access. Try again.' });

    const query = supabaseAdmin
      .from('HomeDocument')
      .select('*, uploader:created_by(id, username, name, first_name, middle_name, last_name)')
      .eq('home_id', homeId)
      .in('visibility', visibility.allowed)
      .order('created_at', { ascending: false });

    const { data, error } = await query;
    if (error) {
      logger.error('Error fetching home documents', { error: error.message, homeId });
      return res.status(500).json({ error: 'Failed to fetch documents' });
    }

    // The apps' "Uploaded by" reads `uploaded_by_name`, the uploader's display name (never the raw user id): the Local
    // Profile name they show neighbors (services/chatPeople.js). Only the name leaves the server, as the Home timeline's
    // `actor_name` does; a deleted account leaves it null.
    const people = await loadChatPeople((data || []).map(document => document.uploader?.id));
    res.json({
      permissions: (access.permissions || []).filter(permission => ['docs.view', 'docs.upload', 'docs.manage',
        'home.edit' /* may share one by link */].includes(permission)),
      documents: (data || []).map(({ uploader, ...document }) => ({
        ...serializeHomeDocument(document),
        uploaded_by_name: uploader ? chatPersonRow({ ...uploader, name: displayNameFromUser(uploader) }, people).name : null,
      })),
    });
  } catch (err) {
    logger.error('Documents fetch error', { error: err.message });
    res.status(500).json({ error: 'Failed to fetch documents' });
  }
});

/**
 * POST /api/homes/:id/documents
 */
router.post('/:id/documents', verifyToken, validate(createHomeDocumentSchema), async (req, res) => {
  try {
    const { id: homeId } = req.params;
    const userId = req.user.id;

    const access = await checkHomePermission(homeId, userId, 'docs.upload');
    if (access.readFailed) return res.status(503).json({ error: 'Could not check home access. Try again.' });
    if (!access.hasAccess) return res.status(403).json({ error: 'No access to this home' });

    const { file_id, doc_type, title, storage_bucket, storage_path, mime_type, size_bytes, visibility, details } = req.body;

    const documentVisibility = await homeDocumentVisibilities(homeId, userId, access);
    if (documentVisibility.readFailed) return res.status(503).json({ error: 'Could not check document access. Try again.' });
    if (!documentVisibility.allowed.includes(visibility)) return res.status(403).json({ error: 'No access to that document visibility' });

    const { data, error } = await supabaseAdmin
      .from('HomeDocument')
      .insert({
        home_id: homeId,
        file_id: file_id || null,
        doc_type,
        title,
        storage_bucket: storage_bucket || null,
        storage_path: storage_path || null,
        mime_type: mime_type || null,
        size_bytes: size_bytes || null,
        visibility: visibility || 'members',
        details: details || {},
        created_by: userId,
      })
      .select()
      .single();

    if (error) {
      logger.error('Error creating home document', { error: error.message, homeId });
      return res.status(500).json({ error: 'Failed to create document' });
    }

    res.status(201).json({ document: data });
  } catch (err) {
    logger.error('Document creation error', { error: err.message });
    res.status(500).json({ error: 'Failed to create document' });
  }
});


// ============ HOME VENDORS ============

/**
 * GET /api/homes/:id/vendors
 */
router.get('/:id/vendors', verifyToken, requireSharedHomeContent, async (req, res) => {
  try {
    const { id: homeId } = req.params;
    const userId = req.user.id;

    const access = await checkHomePermission(homeId, userId, 'vendors.view');
    if (!access.hasAccess) return res.status(403).json({ error: 'No access to this home' });

    const { data, error } = await supabaseAdmin
      .from('HomeVendor')
      .select('*')
      .eq('home_id', homeId)
      .order('name', { ascending: true });

    if (error) {
      logger.error('Error fetching home vendors', { error: error.message, homeId });
      return res.status(500).json({ error: 'Failed to fetch vendors' });
    }

    res.json({ vendors: data || [] });
  } catch (err) {
    logger.error('Vendors fetch error', { error: err.message });
    res.status(500).json({ error: 'Failed to fetch vendors' });
  }
});

/**
 * Whether a vendor's website can be kept: empty (no website), or an http or https address, since the apps open it
 * as a link.
 */
function isVendorWebsite(value) {
  if (value === undefined || value === null || value === '') return true;
  if (typeof value !== 'string') return false;
  const text = value.trim();
  if (!/^https?:\/\/\S+$/i.test(text)) return false;
  try {
    return ['http:', 'https:'].includes(new URL(text).protocol);
  } catch {
    return false;
  }
}

const VENDOR_WEBSITE_REFUSAL = { error: 'website must be an http:// or https:// address' };

/**
 * POST /api/homes/:id/vendors
 */
router.post('/:id/vendors', verifyToken, requireSharedHomeContent, async (req, res) => {
  try {
    const { id: homeId } = req.params;
    const userId = req.user.id;

    const access = await checkHomePermission(homeId, userId, 'vendors.manage');
    if (!access.hasAccess) return res.status(403).json({ error: 'No access to this home' });

    const { name, service_category, phone, email, website, contact, rating, notes } = req.body;

    if (!name) return res.status(400).json({ error: 'name is required' });
    if (!isVendorWebsite(website)) return res.status(400).json(VENDOR_WEBSITE_REFUSAL);

    const { data, error } = await supabaseAdmin
      .from('HomeVendor')
      .insert({
        home_id: homeId,
        name,
        service_category: service_category || null,
        phone: phone || null,
        email: email || null,
        website: website ? website.trim() : null,
        contact: contact || {},
        rating: rating || null,
        notes: notes || null,
        created_by: userId,
      })
      .select()
      .single();

    if (error) {
      logger.error('Error creating home vendor', { error: error.message, homeId });
      return res.status(500).json({ error: 'Failed to create vendor' });
    }

    res.status(201).json({ vendor: data });
  } catch (err) {
    logger.error('Vendor creation error', { error: err.message });
    res.status(500).json({ error: 'Failed to create vendor' });
  }
});

/**
 * PUT /api/homes/:id/vendors/:vendorId
 */
router.put('/:id/vendors/:vendorId', verifyToken, requireSharedHomeContent, async (req, res) => {
  try {
    const { id: homeId, vendorId } = req.params;
    const userId = req.user.id;

    const access = await checkHomePermission(homeId, userId, 'vendors.manage');
    if (!access.hasAccess) return res.status(403).json({ error: 'No access to this home' });

    const allowed = ['name', 'service_category', 'phone', 'email', 'website', 'contact', 'rating', 'notes', 'trusted', 'history'];
    const updates = {};
    for (const key of allowed) {
      if (req.body[key] !== undefined) updates[key] = req.body[key];
    }
    if (!isVendorWebsite(updates.website)) return res.status(400).json(VENDOR_WEBSITE_REFUSAL);
    if (updates.website) updates.website = updates.website.trim();
    updates.updated_at = new Date().toISOString();

    const { data, error } = await supabaseAdmin
      .from('HomeVendor')
      .update(updates)
      .eq('id', vendorId)
      .eq('home_id', homeId)
      .select()
      .single();

    if (error) {
      logger.error('Error updating home vendor', { error: error.message, vendorId });
      return res.status(500).json({ error: 'Failed to update vendor' });
    }

    res.json({ vendor: data });
  } catch (err) {
    logger.error('Vendor update error', { error: err.message });
    res.status(500).json({ error: 'Failed to update vendor' });
  }
});


// ============ HOME ↔ BUSINESS LINKS ============
// (Favorite / vendor / recommended / blocked businesses)

/**
 * GET /api/homes/:id/businesses
 * List all businesses linked to this home
 */
router.get('/:id/businesses', verifyToken, requireSharedHomeContent, async (req, res) => {
  try {
    const { id: homeId } = req.params;
    const userId = req.user.id;

    const access = await checkHomePermission(homeId, userId, 'vendors.view');
    if (!access.hasAccess) return res.status(403).json({ error: 'No access to this home' });

    const { data, error } = await supabaseAdmin
      .from('HomeBusinessLink')
      .select('id, home_id, business_user_id, kind, notes, created_by, created_at')
      .eq('home_id', homeId)
      .order('created_at', { ascending: false });

    if (error) {
      logger.error('Error fetching home business links', { error: error.message, homeId });
      return res.status(500).json({ error: 'Failed to fetch linked businesses' });
    }

    // A business that closed or went back to draft after it was linked leaves the list, as its profile does.
    const hidden = await unpublishedBusinessIds((data || []).map(l => l.business_user_id));
    const links = (data || []).filter(l => !hidden.has(String(l.business_user_id)));

    // Enrich with business user info
    const businessIds = links.map(l => l.business_user_id);
    let businesses = [];
    if (businessIds.length > 0) {
      const { data: bizUsers } = await supabaseAdmin
        .from('User')
        .select('id, username, name, profile_picture_url, average_rating, review_count')
        .in('id', businessIds);

      const { data: profiles } = await supabaseAdmin
        .from('BusinessProfile')
        .select('business_user_id, categories, business_type, public_phone, website, is_published')
        .in('business_user_id', businessIds);

      const bizMap = {};
      for (const u of (bizUsers || [])) bizMap[u.id] = u;
      const profMap = {};
      for (const p of (profiles || [])) profMap[p.business_user_id] = p;

      businesses = links.map(link => ({
        ...link,
        business: bizMap[link.business_user_id] || null,
        profile: profMap[link.business_user_id] || null,
      }));
    } else {
      businesses = links;
    }

    res.json({ links: businesses });
  } catch (err) {
    logger.error('Home business links fetch error', { error: err.message });
    res.status(500).json({ error: 'Failed to fetch linked businesses' });
  }
});

/**
 * POST /api/homes/:id/businesses
 * Link a business to this home
 */
const linkBusinessSchema = Joi.object({
  business_user_id: Joi.string().uuid().optional(),
  username: Joi.string().optional(),
  kind: Joi.string().valid('favorite', 'vendor', 'building_amenity', 'recommended', 'blocked').default('favorite'),
  notes: Joi.string().allow('', null).optional(),
}).or('business_user_id', 'username');

router.post('/:id/businesses', verifyToken, requireSharedHomeContent, validate(linkBusinessSchema), async (req, res) => {
  try {
    const { id: homeId } = req.params;
    const userId = req.user.id;

    const access = await checkHomePermission(homeId, userId, 'vendors.manage');
    if (!access.hasAccess) return res.status(403).json({ error: 'No access' });

    let businessUserId = req.body.business_user_id;

    // Resolve by username if needed
    if (!businessUserId && req.body.username) {
      const { data: bizUser } = await supabaseAdmin
        .from('User')
        .select('id')
        .eq('username', req.body.username)
        .eq('account_type', 'business')
        .single();

      if (!bizUser) return res.status(404).json({ error: 'Business not found' });
      businessUserId = bizUser.id;
    }

    // Verify the target is actually a business
    const { data: targetUser } = await supabaseAdmin
      .from('User')
      .select('id, account_type')
      .eq('id', businessUserId)
      .single();

    if (!targetUser || targetUser.account_type !== 'business') {
      return res.status(400).json({ error: 'Target user is not a business account' });
    }
    // A draft isn't public (its profile answers 404, and search leaves it out), so it can't be linked.
    if (await isUnpublishedBusiness(businessUserId)) {
      return res.status(404).json({ error: 'Business not found' });
    }

    const { data, error } = await supabaseAdmin
      .from('HomeBusinessLink')
      .insert({
        home_id: homeId,
        business_user_id: businessUserId,
        kind: req.body.kind || 'favorite',
        notes: req.body.notes || null,
        created_by: userId,
      })
      .select()
      .single();

    if (error) {
      if (error.code === '23505') {
        return res.status(409).json({ error: 'This business is already linked with that kind' });
      }
      logger.error('Error linking business', { error: error.message, homeId });
      return res.status(500).json({ error: 'Failed to link business' });
    }

    res.status(201).json({ link: data });
  } catch (err) {
    logger.error('Business link creation error', { error: err.message });
    res.status(500).json({ error: 'Failed to link business' });
  }
});

/**
 * PATCH /api/homes/:id/businesses/:linkId
 * Update a home-business link (change kind or notes)
 */
router.patch('/:id/businesses/:linkId', verifyToken, requireSharedHomeContent, async (req, res) => {
  try {
    const { id: homeId, linkId } = req.params;
    const userId = req.user.id;

    const access = await checkHomePermission(homeId, userId, 'vendors.manage');
    if (!access.hasAccess) return res.status(403).json({ error: 'No access' });

    const allowed = ['kind', 'notes'];
    const updates = {};
    for (const key of allowed) {
      if (req.body[key] !== undefined) updates[key] = req.body[key];
    }

    if (Object.keys(updates).length === 0) {
      return res.status(400).json({ error: 'No fields to update' });
    }

    const { data, error } = await supabaseAdmin
      .from('HomeBusinessLink')
      .update(updates)
      .eq('id', linkId)
      .eq('home_id', homeId)
      .select()
      .single();

    if (error) {
      logger.error('Error updating business link', { error: error.message, linkId });
      return res.status(500).json({ error: 'Failed to update link' });
    }

    res.json({ link: data });
  } catch (err) {
    logger.error('Business link update error', { error: err.message });
    res.status(500).json({ error: 'Failed to update link' });
  }
});

/**
 * DELETE /api/homes/:id/businesses/:linkId
 * Remove a home-business link
 */
router.delete('/:id/businesses/:linkId', verifyToken, requireSharedHomeContent, async (req, res) => {
  try {
    const { id: homeId, linkId } = req.params;
    const userId = req.user.id;

    const access = await checkHomePermission(homeId, userId, 'vendors.manage');
    if (!access.hasAccess) return res.status(403).json({ error: 'No access' });

    const { error } = await supabaseAdmin
      .from('HomeBusinessLink')
      .delete()
      .eq('id', linkId)
      .eq('home_id', homeId);

    if (error) {
      logger.error('Error removing business link', { error: error.message, linkId });
      return res.status(500).json({ error: 'Failed to remove link' });
    }

    res.json({ message: 'Business link removed' });
  } catch (err) {
    logger.error('Business link deletion error', { error: err.message });
    res.status(500).json({ error: 'Failed to remove link' });
  }
});

/**
 * GET /api/homes/:id/businesses/search
 * Search businesses to link (by name/username)
 */
router.get('/:id/businesses/search', verifyToken, requireSharedHomeContent, async (req, res) => {
  try {
    const { id: homeId } = req.params;
    const userId = req.user.id;
    const q = (req.query.q || '').trim();

    const access = await checkHomePermission(homeId, userId, 'vendors.manage');
    if (!access.hasAccess) return res.status(403).json({ error: 'No access to this home' });

    if (!q || q.length < 2) return res.json({ results: [] });

    // Published businesses, found as every other business search finds them, the ones near this home first.
    const { resolveHomeLocation } = require('./businessDiscovery').helpers;
    const at = await resolveHomeLocation(homeId);
    const businesses = await businessesByText({ q, center: at?.lat != null ? { lat: at.lat, lng: at.lon } : null, typing: true, limit: 10 });
    const results = businesses.map((b) => ({
      id: b.business_user_id,
      username: b.username,
      name: b.name,
      profile_picture_url: b.profile_picture_url,
      average_rating: b.average_rating,
      review_count: b.review_count,
      profile: { business_user_id: b.business_user_id, categories: b.categories, business_type: b.business_type, is_published: true },
    }));

    res.json({ results });
  } catch (err) {
    logger.error('Business search error', { error: err.message });
    res.status(500).json({ error: 'Failed to search businesses' });
  }
});


// ============ HOME EMERGENCY INFO ============

/**
 * GET /api/homes/:id/emergencies
 */
router.get('/:id/emergencies', verifyToken, async (req, res) => {
  res.set('Cache-Control', 'private, no-store');
  const denied = () => res.status(403).json({ error: 'You don\'t have permission to view this home\'s emergency info.' });
  try {
    const { id: homeId } = req.params;
    const userId = req.user.id;

    // Emergency info: shutoffs and contacts, and the household's medical and
    // legal details. For the people who live there and whoever reads the home's
    // sensitive records (homeAccessPolicy.seesEmergencyInfo): never a guest, a
    // helper, a child, or a claim that stepped back for a proof.
    const access = await checkHomePermission(homeId, userId, 'emergency.view');
    if (!access.hasAccess) return denied();

    // Reuse the shared Home reader's current IAM, SQL context and Home/owner
    // state fence. The right to read it does not reopen a frozen household.
    const opening = await homeListService.readAccessState(homeId, userId);
    if (opening.mode !== 'shared' || !opening.access.permissions.includes('emergency.view')) return denied();
    const openingKey = JSON.stringify(opening);

    const { data, error } = await supabaseAdmin
      .from('HomeEmergency')
      .select('*')
      .eq('home_id', homeId)
      .order('type', { ascending: true });

    if (error) {
      logger.error('Error fetching home emergencies', { error: error.message, homeId });
      return res.status(500).json({ error: 'Failed to fetch emergency info' });
    }

    const current = await homeListService.readAccessState(homeId, userId);
    if (current.mode !== 'shared' || !current.access.permissions.includes('emergency.view')) return denied();
    if (JSON.stringify(current) !== openingKey) {
      return res.status(503).json({ error: 'Home access changed while loading. Please retry.', code: 'HOME_LIST_ACCESS_CHANGED' });
    }

    // Map to frontend-friendly field names
    const emergencies = (data || []).map(e => ({
      ...e,
      info_type: e.type,
      location_in_home: e.location,
    }));

    res.json({ emergencies, canManage: current.access.permissions.includes('home.edit') });
  } catch (err) {
    if (err.statusCode === 503) return homeListService.sendError(res, err);
    logger.error('Emergencies fetch error', { error: err.message });
    res.status(500).json({ error: 'Failed to fetch emergency info' });
  }
});

// Mutating a household record requires the same current Home/ownership context
// as reading it. home.edit alone can outlive a freeze or an archived Home.
async function canWriteHomeEmergency(homeId, userId) {
  const access = await checkHomePermission(homeId, userId, 'can_manage_home');
  if (!access.hasAccess) return false;
  const current = await homeListService.readAccessState(homeId, userId);
  return current.mode === 'shared' && current.access.permissions.includes('home.edit');
}

/**
 * POST /api/homes/:id/emergencies
 */
router.post('/:id/emergencies', verifyToken, async (req, res) => {
  try {
    const { id: homeId } = req.params;
    const userId = req.user.id;

    if (!await canWriteHomeEmergency(homeId, userId)) {
      return res.status(403).json({ error: 'No permission to manage emergency info for this home' });
    }

    const { type, label, location, details, clientRequestId } = req.body;

    if (!type || !label) {
      return res.status(400).json({ error: 'type and label are required' });
    }
    if (clientRequestId != null && Joi.string().uuid().validate(clientRequestId).error) {
      return res.status(400).json({ error: 'Invalid emergency info request' });
    }

    // One unchanged actor/Home command reuses the same primary key (as issue reports do),
    // so a retry after a lost reply returns the original entry instead of a second one.
    const emergencyId = clientRequestId == null ? null : crypto.createHash('sha256')
      .update('pantopus:home-emergency:v1:' + homeId.toLowerCase() + ':' + userId.toLowerCase() + ':' + clientRequestId.toLowerCase())
      .digest('hex').slice(0, 32);
    const row = {
      ...(emergencyId ? { id: emergencyId } : {}),
      home_id: homeId,
      type,
      label,
      location: location || null,
      details: details || {},
      created_by: userId,
    };
    const created = (entry) => res.status(201).json({ emergency: { ...entry, info_type: entry.type, location_in_home: entry.location } });
    const readRetry = async () => {
      const { data, error } = await supabaseAdmin.from('HomeEmergency').select('*').eq('id', emergencyId).maybeSingle();
      if (error) throw error;
      return data;
    };
    const acknowledgeRetry = (existing) => {
      const { isDeepStrictEqual } = require('node:util');
      if (existing.home_id !== homeId.toLowerCase() || existing.created_by !== userId.toLowerCase() || existing.type !== row.type
          || existing.label !== row.label || existing.location !== row.location || !isDeepStrictEqual(existing.details, row.details)) {
        return res.status(409).json({ error: 'This emergency info request no longer matches the original. Start a new entry for different details.' });
      }
      return created(existing);
    };
    if (emergencyId) {
      const existing = await readRetry();
      if (existing) return acknowledgeRetry(existing);
    }
    const insert = emergencyId
      ? supabaseAdmin.from('HomeEmergency').upsert(row, { onConflict: 'id', ignoreDuplicates: true })
      : supabaseAdmin.from('HomeEmergency').insert(row);
    const { data, error } = await insert.select().maybeSingle();

    if (error) {
      // HomeEmergency_type_chk refuses a type outside the HomeEmergencyType
      // values; that is the caller's input, not a server failure.
      if (error.code === '23514') {
        return res.status(400).json({ error: 'This emergency type is not supported.', code: 'INVALID_EMERGENCY_TYPE' });
      }
      logger.error('Error creating home emergency', { error: error.message, homeId });
      return res.status(500).json({ error: 'Failed to create emergency info' });
    }
    if (!data && emergencyId) {
      const existing = await readRetry();
      if (existing) return acknowledgeRetry(existing);
    }
    if (!data) return res.status(500).json({ error: 'Failed to create emergency info' });

    created(data);
  } catch (err) {
    if (err.statusCode === 503 || err.code === 'HOME_ACCESS_UNAVAILABLE') return homeListService.sendError(res, err);
    logger.error('Emergency creation error', { error: err.message });
    res.status(500).json({ error: 'Failed to create emergency info' });
  }
});

/**
 * PUT /api/homes/:id/emergencies/:emergencyId
 */
router.put('/:id/emergencies/:emergencyId', verifyToken, async (req, res) => {
  try {
    const { id: homeId, emergencyId } = req.params;
    const userId = req.user.id;

    if (!await canWriteHomeEmergency(homeId, userId)) {
      return res.status(403).json({ error: 'No permission to manage emergency info for this home' });
    }

    const { type, label, location, details } = req.body;
    if (!type || !label) {
      return res.status(400).json({ error: 'type and label are required' });
    }

    const { data, error } = await supabaseAdmin
      .from('HomeEmergency')
      .update({
        type,
        label,
        location: location || null,
        details: details || {},
      })
      .eq('id', emergencyId)
      .eq('home_id', homeId)
      .select();

    if (error) {
      if (error.code === '23514') {
        return res.status(400).json({ error: 'This emergency type is not supported.', code: 'INVALID_EMERGENCY_TYPE' });
      }
      logger.error('Error updating home emergency', { error: error.message, homeId, emergencyId });
      return res.status(500).json({ error: 'Failed to update emergency info' });
    }
    if (!data || data.length === 0) {
      return res.status(404).json({ error: 'Emergency info not found', code: 'EMERGENCY_NOT_FOUND' });
    }

    const emergency = data[0];
    res.json({ emergency: { ...emergency, info_type: emergency.type, location_in_home: emergency.location } });
  } catch (err) {
    if (err.statusCode === 503 || err.code === 'HOME_ACCESS_UNAVAILABLE') return homeListService.sendError(res, err);
    logger.error('Emergency update error', { error: err.message });
    res.status(500).json({ error: 'Failed to update emergency info' });
  }
});

/**
 * DELETE /api/homes/:id/emergencies/:emergencyId
 */
router.delete('/:id/emergencies/:emergencyId', verifyToken, async (req, res) => {
  try {
    const { id: homeId, emergencyId } = req.params;
    const userId = req.user.id;

    if (!await canWriteHomeEmergency(homeId, userId)) {
      return res.status(403).json({ error: 'No permission to manage emergency info for this home' });
    }

    const { data, error } = await supabaseAdmin
      .from('HomeEmergency')
      .delete()
      .eq('id', emergencyId)
      .eq('home_id', homeId)
      .select('id');

    if (error) {
      logger.error('Error deleting home emergency', { error: error.message, homeId });
      return res.status(500).json({ error: 'Failed to delete emergency info' });
    }
    if (!data || data.length === 0) {
      return res.status(404).json({ error: 'Emergency info not found', code: 'EMERGENCY_NOT_FOUND' });
    }

    res.json({ message: 'Emergency info deleted' });
  } catch (err) {
    if (err.statusCode === 503 || err.code === 'HOME_ACCESS_UNAVAILABLE') return homeListService.sendError(res, err);
    logger.error('Emergency deletion error', { error: err.message });
    res.status(500).json({ error: 'Failed to delete emergency info' });
  }
});


// ============ HOME ACCESS SECRETS ============

/**
 * GET /api/homes/:id/access
 */
router.get('/:id/access', verifyToken, async (req, res) => {
  // Door, gate and Wi-Fi codes: never kept in a device's HTTP cache.
  res.set('Cache-Control', 'private, no-store');
  try {
    res.json(await homeAccessSecretService.list(req.params.id, req.user.id));
  } catch (err) {
    logger.error('Access secrets fetch error', { errorCode: err.code, homeId: req.params.id });
    res.status(err.statusCode || 503).json({ error: err.message, code: err.code });
  }
});

/**
 * POST /api/homes/:id/access
 */
router.post('/:id/access', verifyToken, async (req, res) => {
  try {
    const secret = await homeAccessSecretService.mutate({ homeId: req.params.id, actorId: req.user.id,
      action: 'create', payload: req.body });
    res.status(201).json({ secret });
  } catch (err) {
    logger.error('Access secret creation error', { errorCode: err.code, homeId: req.params.id });
    res.status(err.statusCode || 503).json({ error: err.message, code: err.code });
  }
});

/**
 * PUT /api/homes/:id/access/:secretId
 */
router.put('/:id/access/:secretId', verifyToken, async (req, res) => {
  try {
    const secret = await homeAccessSecretService.mutate({ homeId: req.params.id, actorId: req.user.id,
      secretId: req.params.secretId, action: 'update', payload: req.body });
    res.json({ secret });
  } catch (err) {
    logger.error('Access secret update error', { errorCode: err.code, homeId: req.params.id });
    res.status(err.statusCode || 503).json({ error: err.message, code: err.code });
  }
});

/**
 * DELETE /api/homes/:id/access/:secretId
 */
router.delete('/:id/access/:secretId', verifyToken, async (req, res) => {
  try {
    await homeAccessSecretService.mutate({ homeId: req.params.id, actorId: req.user.id,
      secretId: req.params.secretId, action: 'delete' });
    res.json({ message: 'Access secret deleted' });
  } catch (err) {
    logger.error('Access secret delete error', { errorCode: err.code, homeId: req.params.id });
    res.status(err.statusCode || 503).json({ error: err.message, code: err.code });
  }
});


// ============ HOME INVITES ============

/**
 * POST /api/homes/:id/invite
 * 
 * Creates a home invitation.
 * - If email provided: checks if user exists in system → sets invitee_user_id too
 * - If user_id provided: fetches their email for notification
 * - Checks for duplicate pending invites
 * - Sends invitation email
 */
router.post('/:id/invite', verifyToken, homeOutboundLimiter, async (req, res) => {
  try {
    const result = await homeInvitationService.write({ homeId: req.params.id, actorId: req.user.id,
      action: 'create', payload: req.body });
    const emailSent = await homeInvitationService.notifyCreated(result, req.body.message);
    res.status(201).json({ invitation: result.invitation, emailSent });
  } catch (err) {
    logger.error('Create home invitation failed', { errorCode: err.code, homeId: req.params.id });
    res.status(err.statusCode || 503).json({ error: err.message, code: err.code });
  }
});




// ============ HOME DEVICES ============

const HOME_DEVICE_COLUMNS = 'id, home_id, device_type, label, status, settings, battery_change_date, created_by, created_at, updated_at';

/**
 * GET /api/homes/:id/devices
 */
router.get('/:id/devices', verifyToken, async (req, res) => {
  res.set('Cache-Control', 'private, no-store');
  try {
    const { id: homeId } = req.params;
    const userId = req.user.id;

    const opening = await homeListService.readAccessState(homeId, userId);
    if (opening.mode !== 'shared' || !opening.access.permissions.includes('devices.view')) {
      return res.status(403).json({ error: 'No permission to view home devices' });
    }
    const canViewCodes = opening.access.permissions.includes('access.view_codes');

    const { data, error } = await supabaseAdmin
      .from('HomeDevice')
      .select(HOME_DEVICE_COLUMNS + (canViewCodes ? ', access_codes' : ''))
      .eq('home_id', homeId)
      .order('label', { ascending: true });

    if (error) {
      logger.error('Error fetching home devices', { error: error.message, homeId });
      return res.status(500).json({ error: 'Failed to fetch devices' });
    }

    const current = await homeListService.readAccessState(homeId, userId);
    if (current.mode !== 'shared' || !current.access.permissions.includes('devices.view')) {
      return res.status(403).json({ error: 'No permission to view home devices' });
    }
    if (JSON.stringify(current) !== JSON.stringify(opening)) {
      return res.status(503).json({ error: 'Home access changed while loading. Please retry.', code: 'HOME_LIST_ACCESS_CHANGED' });
    }

    res.json({ devices: data || [] });
  } catch (err) {
    if (err.statusCode === 503) return homeListService.sendError(res, err);
    logger.error('Devices fetch error', { error: err.message });
    res.status(500).json({ error: 'Failed to fetch devices' });
  }
});

/**
 * POST /api/homes/:id/devices
 */
router.post('/:id/devices', verifyToken, async (req, res) => {
  res.set('Cache-Control', 'private, no-store');
  try {
    const { id: homeId } = req.params;
    const userId = req.user.id;

    const opening = await homeListService.readAccessState(homeId, userId);
    if (opening.mode !== 'shared' || !opening.access.permissions.includes('devices.manage')) {
      return res.status(403).json({ error: 'No permission to manage home devices' });
    }

    const { device_type, label, status: deviceStatus, settings, access_codes, battery_change_date } = req.body;

    if (!device_type || !label) {
      return res.status(400).json({ error: 'device_type and label are required' });
    }
    if (access_codes != null && (typeof access_codes !== 'object' || Array.isArray(access_codes))) {
      return res.status(400).json({ error: 'access_codes must be an object' });
    }
    // Device management does not grant management or viewing of entry codes.
    if (Object.keys(access_codes || {}).length && !opening.access.permissions.includes('access.manage')) {
      return res.status(403).json({ error: 'No permission to manage device access codes' });
    }
    const canViewCodes = opening.access.permissions.includes('access.view_codes');

    const { data, error } = await supabaseAdmin
      .from('HomeDevice')
      .insert({
        home_id: homeId,
        device_type,
        label,
        status: deviceStatus || 'offline',
        settings: settings || {},
        access_codes: access_codes || {},
        battery_change_date: battery_change_date || null,
        created_by: userId,
      })
      .select(HOME_DEVICE_COLUMNS + (canViewCodes ? ', access_codes' : ''))
      .single();

    if (error) {
      logger.error('Error creating home device', { error: error.message, homeId });
      return res.status(500).json({ error: 'Failed to create device' });
    }

    res.status(201).json({ device: data });
  } catch (err) {
    if (err.statusCode === 503) return homeListService.sendError(res, err);
    logger.error('Device creation error', { error: err.message });
    res.status(500).json({ error: 'Failed to create device' });
  }
});


// ============ HOME ASSETS ============

/**
 * GET /api/homes/:id/assets
 * The home's records of appliances and valuables (with serial numbers, prices and warranty
 * dates) need assets.view, as the table's own policy and the records photo reads require;
 * being in the home (a guest, a service provider) isn't enough.
 */
router.get('/:id/assets', verifyToken, requireSharedHomeContent, async (req, res) => {
  try {
    const { id: homeId } = req.params;
    const userId = req.user.id;
    if (Joi.string().uuid().validate(homeId).error) return res.status(400).json({ error: 'Invalid Home id' });

    const access = await checkHomePermission(homeId, userId, 'assets.view');
    if (!access.hasAccess) return res.status(403).json({ error: "You do not have permission to see this home's records." });

    const { data, error } = await supabaseAdmin
      .from('HomeAsset')
      .select('*')
      .eq('home_id', homeId)
      .order('name', { ascending: true });

    if (error) {
      logger.error('Error fetching home assets', { error: error.message, homeId });
      return res.status(500).json({ error: 'Failed to fetch assets' });
    }

    res.set('Cache-Control', 'private, no-store');
    res.json({ assets: data || [] });
  } catch (err) {
    if (err.code === 'HOME_ACCESS_UNAVAILABLE') return res.status(503).json({ error: err.message, code: err.code });
    logger.error('Assets fetch error', { error: err.message });
    res.status(500).json({ error: 'Failed to fetch assets' });
  }
});

/**
 * POST /api/homes/:id/assets
 * Adding an appliance or other item to the Home's records needs assets.manage, as the
 * table's own policy and the records photo route require.
 * With `request_id` (the assistant card's id), the same request for this home and person
 * answers 200 with the item it added (`replayed: true`) instead of adding it again.
 */
router.post('/:id/assets', verifyToken, requireSharedHomeContent, validate(createHomeAssetSchema), async (req, res) => {
  try {
    const { id: homeId } = req.params;
    const userId = req.user.id;
    if (Joi.string().uuid().validate(homeId).error) return res.status(400).json({ error: 'Invalid Home id' });

    const access = await checkHomePermission(homeId, userId, 'assets.manage');
    if (!access.hasAccess) return res.status(403).json({ error: 'You do not have permission to add items to this home.' });

    const { category, name, room, brand, model, serial_number, purchase_date, purchase_price, warranty_expires_at, notes, details, request_id: requestId } = req.body;

    // One request for this actor and Home reuses the same primary key, as issues do.
    const assetId = requestId ? crypto.createHash('sha256')
      .update('pantopus:home-asset:v1:' + homeId.toLowerCase() + ':' + userId.toLowerCase() + ':' + requestId.toLowerCase())
      .digest('hex').slice(0, 32) : null;
    const readAdded = async () => {
      const { data: added, error: readError } = await supabaseAdmin.from('HomeAsset').select('*')
        .eq('id', assetId).eq('home_id', homeId).maybeSingle();
      if (readError) throw readError;
      return added;
    };
    if (assetId) {
      const added = await readAdded();
      if (added) return res.status(200).json({ asset: added, replayed: true });
    }

    const row = {
      ...(assetId ? { id: assetId } : {}),
      home_id: homeId,
      category,
      name,
      room: room || null,
      brand: brand || null,
      model: model || null,
      serial_number: serial_number || null,
      purchase_date: purchase_date || null,
      purchase_price: purchase_price || null,
      warranty_expires_at: warranty_expires_at || null,
      notes: notes || null,
      details: details || {},
      created_by: userId,
    };
    const { data, error } = assetId
      ? await supabaseAdmin.from('HomeAsset').upsert(row, { onConflict: 'id', ignoreDuplicates: true }).select().maybeSingle()
      : await supabaseAdmin.from('HomeAsset').insert(row).select().single();

    if (error) {
      logger.error('Error creating home asset', { error: error.message, homeId });
      return res.status(500).json({ error: 'Failed to create asset' });
    }
    // Two runs at once: the other one added it.
    if (!data && assetId) {
      const added = await readAdded();
      if (added) return res.status(200).json({ asset: added, replayed: true });
    }
    if (!data) return res.status(500).json({ error: 'Failed to create asset' });

    res.status(201).json({ asset: data });
  } catch (err) {
    if (err.code === 'HOME_ACCESS_UNAVAILABLE') return res.status(503).json({ error: err.message, code: err.code });
    logger.error('Asset creation error', { error: err.message });
    res.status(500).json({ error: 'Failed to create asset' });
  }
});


// ============ DASHBOARD AGGREGATE ============

router.get('/:id/dashboard-access', verifyToken, async (req, res) => {
  res.set('Cache-Control', 'private, no-store');
  if (Joi.string().uuid().validate(req.params.id).error) return res.status(400).json({ error: 'Invalid Home id' });
  const dashboardService = require('../services/homeDashboardService');
  try {
    const access = await dashboardService.readAuthority({ homeId: req.params.id, actorId: req.user.id });
    return res.status(access.hasAccess ? 200 : 403).json(access);
  } catch (error) { return dashboardService.sendError(res, error); }
});

/**
 * GET /api/homes/:id/dashboard
 * Returns card-based dashboard data in a single request
 */
router.get('/:id/dashboard', verifyToken, async (req, res) => {
  res.set('Cache-Control', 'private, no-store');
  if (Joi.string().uuid().validate(req.params.id).error) return res.status(400).json({ error: 'Invalid Home id' });
  const dashboardService = require('../services/homeDashboardService');
  try {
    const dashboard = await dashboardService.read({
      homeId: req.params.id, actorId: req.user.id,
      includeHealthScore: req.query.include_health_score === 'true',
    });
    return res.json({ ...dashboard, task_session: { ...getRequestSessionScope(req), home_id: req.params.id } });
  } catch (error) {
    return dashboardService.sendError(res, error);
  }
});


// ============ RESIDENCY CLAIMS (Provisional Residency) ============

/**
 * POST /:id/claim - Submit a residency claim for a home
 * Allows users to claim provisional residency.
 * Pending admission and private setup follow the current residency policy.
 */
// Both submission versions use the signed-in admission budget. Saving a claim
// requests no postage; the explicit postcard operation has its own allowance.
const { homeResidencySubmissionLimiter } = require('../middleware/rateLimiter');
const residencyLegacy = require('../services/homeResidencyLegacyService');
const residencySubmission = require('../services/homeResidencySubmissionService');
const residencySubmissionNoStore = (_req, res, next) => { res.set('Cache-Control', 'private, no-store'); next(); };
// New clients retain the original UUID before submitting. This command saves
// pending admission and its next step; postcard delivery has its own request.
router.post('/:id/residency-submissions', residencySubmissionNoStore, verifyToken, homeResidencySubmissionLimiter, async (req, res) => {
  try {
    const { request_id, ...intent } = req.body || {};
    residencySubmission.send(res, await residencySubmission.submit({ homeId: req.params.id,
      actorId: req.user.id, requestId: request_id, intent }));
  } catch (error) { residencySubmission.sendError(res, error); }
});
router.get('/:id/residency-submissions/:requestId', residencySubmissionNoStore, verifyToken, async (req, res) => {
  try { residencySubmission.send(res, await residencySubmission.read({ homeId: req.params.id,
    actorId: req.user.id, requestId: req.params.requestId })); }
  catch (error) { residencySubmission.sendError(res, error); }
});
router.post('/:id/residency-submissions/:requestId/cancel', residencySubmissionNoStore, verifyToken, async (req, res) => {
  try { residencySubmission.send(res, await residencySubmission.cancel({ homeId: req.params.id,
    actorId: req.user.id, requestId: req.params.requestId })); }
  catch (error) { residencySubmission.sendError(res, error); }
});

// Older clients have optional relationship/address assertions, not a protected
// request UUID or reviewed snapshot. The service shares atomic admission policy.
router.post('/:id/claim', residencySubmissionNoStore, verifyToken, homeResidencySubmissionLimiter, async (req, res) => {
  try { residencyLegacy.send(res, await residencyLegacy.submit({ homeId: req.params.id,
    actorId: req.user.id, intent: req.body })); }
  catch (error) { residencyLegacy.sendError(res, error); }
});

// GET /:id/claims is mounted by homeIam/homeResidencyClaims before this
// router. Its safe pending projection and current authority share one SQL scope.

/** Prepared current review; this session proof never grants membership authority. */
router.get('/:id/claim/:claimId/review', verifyToken, async (req, res) => {
  try {
    res.set('Cache-Control', 'private, no-store');
    if (!requireExpectedSessionScope(req, res)) return;
    const session = getRequestSessionScope(req);
    const result = await homeResidencyReviewService.read({ homeId: req.params.id,
      claimId: req.params.claimId, actorId: req.user.id });
    res.json({ ...result, residency_session: { ...session, home_id: result.home_id } });
  } catch (error) { homeResidencyReviewService.sendError(res, error); }
});

const residencyDecisionIdentity = {
  request_id: Joi.string().guid(),
  review_token: Joi.string().pattern(/^[a-f0-9]{64}$/),
};
const residencyApprovalSchema = Joi.object({
  ...residencyDecisionIdentity, proposed_role: Joi.string().trim().max(64).allow('', null),
}).and('request_id', 'review_token');
const residencyRejectionSchema = Joi.object({
  ...residencyDecisionIdentity, reason: Joi.string().trim().max(2000).allow('', null),
}).and('request_id', 'review_token');

/** Original approval receipt and today's membership are returned separately. */
router.post('/:id/claim/:claimId/approve', verifyToken, validate(residencyApprovalSchema), async (req, res) => {
  try {
    res.set('Cache-Control', 'private, no-store');
    if (!requireExpectedSessionScope(req, res, { required: req.body.request_id !== undefined })) return;
    const session = getRequestSessionScope(req);
    const result = await homeResidencyReviewService.decide({ homeId: req.params.id, actorId: req.user.id,
      action: 'approve', claimId: req.params.claimId, role: req.body.proposed_role,
      requestId: req.body.request_id, reviewToken: req.body.review_token });
    if (!result.replayed) {
      // The transaction is already committed. A notification failure must not
      // pretend the admission failed or cause the client to apply it again.
      try {
        await require('../services/notificationService').createNotification({
          userId: result.target_id, type: 'residency_approved', title: 'Welcome home!',
          // A household's approval is household access, not address proof: Place still asks this person to verify.
          body: result.home_label ? `You're now in the household at ${result.home_label}.` : "You're now in the household.", icon: '🏡',
          link: `/homes/${req.params.id}/dashboard`,
          metadata: { home_id: req.params.id, claim_id: req.params.claimId },
        });
      } catch (err) { logger.error('Residency approval notification failed', { errorCode: err.code }); }
    }
    res.json({ ...result, message: result.replayed
      ? 'Original approval confirmed. Review the current membership below.' : 'Claim approved, membership confirmed',
    residency_session: { ...session, home_id: result.home_id } });
  } catch (err) {
    logger.error('Approve claim error', { errorCode: err.code, homeId: req.params.id });
    homeResidencyReviewService.sendError(res, err);
  }
});

/**
 * POST /:id/claim/:claimId/reject - Reject a residency claim
 */
router.post('/:id/claim/:claimId/reject', verifyToken, validate(residencyRejectionSchema), async (req, res) => {
  try {
    res.set('Cache-Control', 'private, no-store');
    if (!requireExpectedSessionScope(req, res, { required: req.body.request_id !== undefined })) return;
    const session = getRequestSessionScope(req);
    const result = await homeResidencyReviewService.decide({ homeId: req.params.id, actorId: req.user.id,
      action: 'reject', claimId: req.params.claimId, reason: req.body.reason,
      requestId: req.body.request_id, reviewToken: req.body.review_token });
    if (!result.replayed) {
      // Home claims PR 4: a no ends probation (the membership is suspended), and asking again is refused. Their way
      // back is proof by mail, which goes to Pantopus review; the residency page offers it.
      const suspended = result.occupancy?.is_active === false && result.occupancy.verification_status === 'suspended_challenged';
      const probationEnded = suspended && result.occupancy.verification_source === 'probation';
      // Someone who had proved the address: Pantopus reviews the proof they gave (open_home_residency_dispute). No review
      // opens when that proof isn't for the home's address as it is now, so the notice says so only when there is one.
      const provedBefore = suspended && result.occupancy.verification_source === 'address';
      const postcards = require('../services/homePostcardVerificationService');
      const inReview = provedBefore && await postcards.openDispute(req.params.id, result.target_id).then(Boolean, () => null);
      if (provedBefore) postcards.alertDispute(req.params.id, result.target_id);
      // Mail isn't offered while a hold stops their postcards here, or while it isn't known what stands: their residency
      // status says what they can do, and it doesn't say why.
      const offerMail = inReview !== null
        && !(await require('../services/addressValidation/addressReviewService').postcardReportOpen(req.params.id, result.target_id).catch(() => true));
      const answer = probationEnded ? "Someone in the household said you don't live there, so your probation ended."
        : suspended ? "Someone in the household said you don't live there, so your access ended." : 'The household declined your request.';
      try {
        await require('../services/notificationService').createNotification({
          userId: result.target_id, type: 'residency_rejected', title: probationEnded ? 'Your probation ended' : 'Verification update',
          body: inReview
            ? "Someone in the household said you don't live there. You proved the address by mail, so Pantopus is reviewing it. Your access stays off until then."
            : !offerMail ? `${answer} Open your residency status to see what you can do next.`
              : suspended ? `${answer} If you do live there, verify your address by mail and Pantopus will review it.`
                : `${answer} If you live there, verify your address by mail and Pantopus will review it, or send your request again.`,
          icon: '📬', link: `/homes/${req.params.id}/residency`,
          metadata: { home_id: req.params.id, claim_id: req.params.claimId },
        });
      } catch (err) { logger.error('Residency rejection notification failed', { errorCode: err.code }); }
    }
    res.json({ ...result, message: result.replayed
      ? 'Original rejection confirmed. Review the current claim below.' : 'Claim rejected',
    residency_session: { ...session, home_id: result.home_id } });
  } catch (err) {
    logger.error('Reject claim error', { errorCode: err.code, homeId: req.params.id });
    homeResidencyReviewService.sendError(res, err);
  }
});

// ============ HOME PETS ============

const createPetSchema = Joi.object({
  name: Joi.string().required().max(100),
  species: Joi.string().required().valid('dog', 'cat', 'bird', 'fish', 'reptile', 'rabbit', 'hamster', 'other'),
  breed: Joi.string().max(100).allow(null, ''),
  age_years: Joi.number().min(0).max(100).allow(null),
  weight_lbs: Joi.number().min(0).max(9999).allow(null),
  vet_name: Joi.string().max(200).allow(null, ''),
  vet_phone: Joi.string().max(30).allow(null, ''),
  vet_address: Joi.string().max(500).allow(null, ''),
  vaccine_notes: Joi.string().max(2000).allow(null, ''),
  feeding_schedule: Joi.string().max(1000).allow(null, ''),
  medications: Joi.string().max(1000).allow(null, ''),
  microchip_id: Joi.string().max(50).allow(null, ''),
  photo_url: Joi.string().uri().max(2000).allow(null, ''),
  notes: Joi.string().max(2000).allow(null, ''),
});

const updatePetSchema = createPetSchema.fork(
  ['name', 'species'],
  (field) => field.optional()
);

/**
 * GET /api/homes/:id/pets
 */
router.get('/:id/pets', verifyToken, requireSharedHomeContent, async (req, res) => {
  try {
    const { id: homeId } = req.params;
    const userId = req.user.id;

    const access = await checkHomePermission(homeId, userId, 'home.view');
    if (!access.hasAccess) return res.status(403).json({ error: 'No access to this home' });

    const { data, error } = await supabaseAdmin
      .from('HomePet')
      .select('*')
      .eq('home_id', homeId)
      .order('created_at', { ascending: false });

    if (error) {
      // An unavailable read is an error, never a confirmed-empty list.
      logger.error('Error fetching pets', { error: error.message, homeId });
      return res.status(500).json({ error: 'Failed to fetch pets' });
    }

    res.json({ pets: data || [] });
  } catch (err) {
    logger.error('Pets fetch error', { error: err.message });
    res.status(500).json({ error: 'Failed to fetch pets' });
  }
});

/**
 * POST /api/homes/:id/pets
 */
router.post('/:id/pets', verifyToken, requireSharedHomeContent, validate(createPetSchema), async (req, res) => {
  try {
    const { id: homeId } = req.params;
    const userId = req.user.id;

    const access = await checkHomePermission(homeId, userId, 'home.edit');
    if (!access.hasAccess) return res.status(403).json({ error: 'No permission to add pets' });

    const {
      name, species, breed, age_years, weight_lbs,
      vet_name, vet_phone, vet_address, vaccine_notes,
      feeding_schedule, medications, microchip_id, photo_url, notes,
    } = req.body;

    const { data, error } = await supabaseAdmin
      .from('HomePet')
      .insert({
        home_id: homeId,
        name,
        species,
        breed: breed || null,
        age_years: age_years ?? null,
        weight_lbs: weight_lbs ?? null,
        vet_name: vet_name || null,
        vet_phone: vet_phone || null,
        vet_address: vet_address || null,
        vaccine_notes: vaccine_notes || null,
        feeding_schedule: feeding_schedule || null,
        medications: medications || null,
        microchip_id: microchip_id || null,
        photo_url: photo_url || null,
        notes: notes || null,
        created_by: userId,
      })
      .select()
      .single();

    if (error) {
      logger.error('Error creating pet', { error: error.message, homeId });
      return res.status(500).json({ error: 'Failed to create pet' });
    }

    writeAuditLog(homeId, userId, 'pet.create', 'HomePet', data.id, { name, species });

    res.status(201).json({ pet: data });
  } catch (err) {
    logger.error('Pet creation error', { error: err.message });
    res.status(500).json({ error: 'Failed to create pet' });
  }
});

/**
 * PUT /api/homes/:id/pets/:petId
 */
router.put('/:id/pets/:petId', verifyToken, requireSharedHomeContent, validate(updatePetSchema), async (req, res) => {
  try {
    const { id: homeId, petId } = req.params;
    const userId = req.user.id;

    const access = await checkHomePermission(homeId, userId, 'home.edit');
    if (!access.hasAccess) return res.status(403).json({ error: 'No permission to edit pets' });

    const allowed = [
      'name', 'species', 'breed', 'age_years', 'weight_lbs',
      'vet_name', 'vet_phone', 'vet_address', 'vaccine_notes',
      'feeding_schedule', 'medications', 'microchip_id', 'photo_url', 'notes',
    ];
    const updates = {};
    for (const key of allowed) {
      if (req.body[key] !== undefined) updates[key] = req.body[key];
    }
    updates.updated_at = new Date().toISOString();

    const { data, error } = await supabaseAdmin
      .from('HomePet')
      .update(updates)
      .eq('id', petId)
      .eq('home_id', homeId)
      .select()
      .single();

    if (error) {
      logger.error('Error updating pet', { error: error.message, petId });
      return res.status(500).json({ error: 'Failed to update pet' });
    }

    if (!data) return res.status(404).json({ error: 'Pet not found' });

    writeAuditLog(homeId, userId, 'pet.update', 'HomePet', petId, { fields: Object.keys(updates) });

    res.json({ pet: data });
  } catch (err) {
    logger.error('Pet update error', { error: err.message });
    res.status(500).json({ error: 'Failed to update pet' });
  }
});

/**
 * DELETE /api/homes/:id/pets/:petId
 */
router.delete('/:id/pets/:petId', verifyToken, requireSharedHomeContent, async (req, res) => {
  try {
    const { id: homeId, petId } = req.params;
    const userId = req.user.id;

    const access = await checkHomePermission(homeId, userId, 'home.edit');
    if (!access.hasAccess) return res.status(403).json({ error: 'No permission to delete pets' });

    const { error } = await supabaseAdmin
      .from('HomePet')
      .delete()
      .eq('id', petId)
      .eq('home_id', homeId);

    if (error) {
      logger.error('Error deleting pet', { error: error.message, petId });
      return res.status(500).json({ error: 'Failed to delete pet' });
    }

    writeAuditLog(homeId, userId, 'pet.delete', 'HomePet', petId);

    res.json({ message: 'Pet deleted' });
  } catch (err) {
    logger.error('Pet delete error', { error: err.message });
    res.status(500).json({ error: 'Failed to delete pet' });
  }
});


// ============ HOME POLLS ============

async function homePollAccess(homeId, userId, permission = 'home.view') {
  const opening = await homeListService.readAccessState(homeId, userId);
  if (opening.mode !== 'shared' || !opening.access.permissions.includes(permission)) return null;
  // Polls use the same Home record visibility policy as documents.
  const visibility = await homeDocumentVisibilities(homeId, userId, opening.access);
  if (visibility.readFailed) throw Object.assign(new Error('Could not check poll access'), { statusCode: 503 });
  return { opening, visibilities: visibility.allowed };
}

const createPollSchema = Joi.object({
  title: Joi.string().required().max(200),
  description: Joi.string().max(2000).allow(null, ''),
  poll_type: Joi.string().valid('single_choice', 'multiple_choice', 'yes_no', 'ranking').default('single_choice'),
  options: Joi.array().items(Joi.object()).min(2).max(20).required(),
  closes_at: Joi.date().iso().allow(null),
  visibility: Joi.string().valid('public', 'members', 'managers', 'sensitive').default('members'),
});

const updatePollSchema = Joi.object({
  title: Joi.string().max(200),
  description: Joi.string().max(2000).allow(null, ''),
  status: Joi.string().valid('open', 'closed', 'canceled'),
  closes_at: Joi.date().iso().allow(null),
  visibility: Joi.string().valid('public', 'members', 'managers', 'sensitive'),
});

const voteSchema = Joi.object({
  selected_options: Joi.alternatives().try(
    Joi.array().items(Joi.any()).min(1),
    Joi.any()
  ).required(),
});

/**
 * GET /api/homes/:id/polls
 */
router.get('/:id/polls', verifyToken, async (req, res) => {
  res.set('Cache-Control', 'private, no-store');
  try {
    const { id: homeId } = req.params;
    const userId = req.user.id;

    const access = await homePollAccess(homeId, userId);
    if (!access) return res.status(403).json({ error: 'No access to this home' });

    const { data: polls, error } = await supabaseAdmin
      .from('HomePoll')
      .select('*')
      .eq('home_id', homeId)
      .in('visibility', access.visibilities)
      .order('created_at', { ascending: false });

    if (error) {
      // An unavailable read is an error, never a confirmed-empty list.
      logger.error('Error fetching polls', { error: error.message, homeId });
      return res.status(500).json({ error: 'Failed to fetch polls' });
    }

    // Fetch vote counts for all polls
    const pollIds = (polls || []).map(p => p.id);
    let voteCounts = {};
    let myVotes = {};
    // Per-option breakdown: poll_id -> { option_key: count }. Mobile uses
    // this to render the "Leading: <option> · N votes" chip on the list
    // row without an N+1 fetch.
    let optionBreakdown = {};

    if (pollIds.length > 0) {
      const [countsRes, myVotesRes] = await Promise.allSettled([
        supabaseAdmin
          .from('HomePollVote')
          .select('poll_id, selected_options')
          .in('poll_id', pollIds),
        supabaseAdmin
          .from('HomePollVote')
          .select('poll_id, selected_options')
          .in('poll_id', pollIds)
          .eq('user_id', userId),
      ]);

      if (countsRes.status === 'fulfilled' && countsRes.value.data) {
        for (const v of countsRes.value.data) {
          voteCounts[v.poll_id] = (voteCounts[v.poll_id] || 0) + 1;
          const opts = Array.isArray(v.selected_options) ? v.selected_options : [v.selected_options];
          if (!optionBreakdown[v.poll_id]) optionBreakdown[v.poll_id] = {};
          for (const opt of opts) {
            if (opt == null) continue;
            const key = typeof opt === 'string' || typeof opt === 'number'
              ? String(opt)
              : (opt.id || opt.label || opt.key || JSON.stringify(opt));
            optionBreakdown[v.poll_id][key] = (optionBreakdown[v.poll_id][key] || 0) + 1;
          }
        }
      }

      if (myVotesRes.status === 'fulfilled' && myVotesRes.value.data) {
        for (const v of myVotesRes.value.data) {
          myVotes[v.poll_id] = v.selected_options;
        }
      }
    }

    const enriched = (polls || []).map(p => ({
      ...p,
      vote_count: voteCounts[p.id] || 0,
      option_counts: optionBreakdown[p.id] || {},
      my_vote: myVotes[p.id] || null,
    }));

    const current = await homePollAccess(homeId, userId);
    if (!current) return res.status(403).json({ error: 'No access to this home' });
    if (JSON.stringify(current) !== JSON.stringify(access)) {
      return res.status(503).json({ error: 'Home access changed while loading. Please retry.', code: 'HOME_LIST_ACCESS_CHANGED' });
    }
    res.json({ polls: enriched });
  } catch (err) {
    if (err.statusCode === 503) return homeListService.sendError(res, err);
    logger.error('Polls fetch error', { error: err.message });
    res.status(500).json({ error: 'Failed to fetch polls' });
  }
});

/**
 * POST /api/homes/:id/polls
 */
router.post('/:id/polls', verifyToken, validate(createPollSchema), async (req, res) => {
  res.set('Cache-Control', 'private, no-store');
  try {
    const { id: homeId } = req.params;
    const userId = req.user.id;

    const access = await homePollAccess(homeId, userId, 'home.edit');
    if (!access) return res.status(403).json({ error: 'No permission to create polls' });

    const { title, description, poll_type, options, closes_at, visibility } = req.body;
    if (!access.visibilities.includes(visibility || 'members')) return res.status(403).json({ error: 'No access to that poll visibility' });

    const { data, error } = await supabaseAdmin
      .from('HomePoll')
      .insert({
        home_id: homeId,
        title,
        description: description || null,
        poll_type: poll_type || 'single_choice',
        options,
        closes_at: closes_at || null,
        visibility: visibility || 'members',
        created_by: userId,
      })
      .select()
      .single();

    if (error) {
      logger.error('Error creating poll', { error: error.message, homeId });
      return res.status(500).json({ error: 'Failed to create poll' });
    }

    writeAuditLog(homeId, userId, 'poll.create', 'HomePoll', data.id, { title });

    res.status(201).json({ poll: data });
  } catch (err) {
    if (err.statusCode === 503) return homeListService.sendError(res, err);
    logger.error('Poll creation error', { error: err.message });
    res.status(500).json({ error: 'Failed to create poll' });
  }
});

/**
 * POST /api/homes/:id/polls/:pollId/vote
 */
router.post('/:id/polls/:pollId/vote', verifyToken, validate(voteSchema), async (req, res) => {
  res.set('Cache-Control', 'private, no-store');
  try {
    const { id: homeId, pollId } = req.params;
    const userId = req.user.id;

    const access = await homePollAccess(homeId, userId);
    if (!access) return res.status(403).json({ error: 'No access to this home' });

    // Verify poll exists and is open
    const { data: poll, error: pollErr } = await supabaseAdmin
      .from('HomePoll')
      .select('id, status, closes_at')
      .eq('id', pollId)
      .eq('home_id', homeId)
      .in('visibility', access.visibilities)
      .single();

    if (pollErr || !poll) return res.status(404).json({ error: 'Poll not found' });
    if (poll.status !== 'open') return res.status(400).json({ error: 'Poll is not open for voting' });
    if (poll.closes_at && new Date(poll.closes_at) < new Date()) {
      return res.status(400).json({ error: 'Poll has expired' });
    }

    let { selected_options } = req.body;
    // Normalize to array
    if (!Array.isArray(selected_options)) {
      selected_options = [selected_options];
    }

    // Upsert vote (allows changing vote)
    const { data, error } = await supabaseAdmin
      .from('HomePollVote')
      .upsert(
        {
          poll_id: pollId,
          user_id: userId,
          selected_options,
        },
        { onConflict: 'poll_id,user_id' }
      )
      .select()
      .single();

    if (error) {
      logger.error('Error casting vote', { error: error.message, pollId });
      return res.status(500).json({ error: 'Failed to cast vote' });
    }

    writeAuditLog(homeId, userId, 'poll.vote', 'HomePoll', pollId);

    res.json({ vote: data });
  } catch (err) {
    if (err.statusCode === 503) return homeListService.sendError(res, err);
    logger.error('Vote error', { error: err.message });
    res.status(500).json({ error: 'Failed to cast vote' });
  }
});

/**
 * PUT /api/homes/:id/polls/:pollId
 */
router.put('/:id/polls/:pollId', verifyToken, validate(updatePollSchema), async (req, res) => {
  res.set('Cache-Control', 'private, no-store');
  try {
    const { id: homeId, pollId } = req.params;
    const userId = req.user.id;

    const access = await homePollAccess(homeId, userId, 'home.edit');
    if (!access) return res.status(403).json({ error: 'No permission to edit polls' });
    if (req.body.visibility !== undefined && !access.visibilities.includes(req.body.visibility)) {
      return res.status(403).json({ error: 'No access to that poll visibility' });
    }

    const allowed = ['title', 'description', 'status', 'closes_at', 'visibility'];
    const updates = {};
    for (const key of allowed) {
      if (req.body[key] !== undefined) updates[key] = req.body[key];
    }
    updates.updated_at = new Date().toISOString();

    const { data, error } = await supabaseAdmin
      .from('HomePoll')
      .update(updates)
      .eq('id', pollId)
      .eq('home_id', homeId)
      .in('visibility', access.visibilities)
      .select()
      .maybeSingle();

    if (error) {
      logger.error('Error updating poll', { error: error.message, pollId });
      return res.status(500).json({ error: 'Failed to update poll' });
    }

    if (!data) return res.status(404).json({ error: 'Poll not found' });

    writeAuditLog(homeId, userId, 'poll.update', 'HomePoll', pollId, { fields: Object.keys(updates) });

    res.json({ poll: data });
  } catch (err) {
    if (err.statusCode === 503) return homeListService.sendError(res, err);
    logger.error('Poll update error', { error: err.message });
    res.status(500).json({ error: 'Failed to update poll' });
  }
});


// ============ HOME ACTIVITY LOG ============

/**
 * GET /api/homes/:id/activity
 * Paginated audit log — admins only
 */
router.get('/:id/activity', verifyToken, async (req, res) => {
  try {
    const { id: homeId } = req.params;
    const userId = req.user.id;

    const access = await checkHomePermission(homeId, userId, 'security.manage');
    if (!access.hasAccess) return res.status(403).json({ error: 'No permission to view activity log' });

    const page = Math.max(1, parseInt(req.query.page) || 1);
    const limit = Math.min(100, Math.max(1, parseInt(req.query.limit) || 20));
    const offset = (page - 1) * limit;

    const [dataRes, countRes] = await Promise.allSettled([
      supabaseAdmin
        .from('HomeAuditLog')
        .select('*')
        .eq('home_id', homeId)
        // Rows written in one transaction share created_at; id breaks the tie
        // so offset pages neither repeat nor skip a row.
        .order('created_at', { ascending: false })
        .order('id', { ascending: false })
        .range(offset, offset + limit - 1),
      supabaseAdmin
        .from('HomeAuditLog')
        .select('id', { count: 'exact', head: true })
        .eq('home_id', homeId),
    ]);

    const entries = await homeClaimRoutingService.withoutClaimants(dataRes.status === 'fulfilled' ? dataRes.value.data : null);
    const total = (countRes.status === 'fulfilled' ? countRes.value.count : null) ?? 0;

    res.json({
      activity: entries,
      pagination: {
        page,
        limit,
        total,
        pages: Math.ceil(total / limit),
      },
    });
  } catch (err) {
    logger.error('Activity log error', { error: err.message });
    res.status(500).json({ error: 'Failed to fetch activity log' });
  }
});


// ============ HOME INTELLIGENCE ENDPOINTS ============

const { computeHealthScore, getHealthScore, invalidateHealthScoreCache, canReadHealthScore } = require('../services/homeHealthService');
const { getOrCreateChecklist, updateChecklistItem, linkGigToChecklist, getChecklistHistory } = require('../services/seasonalChecklistService');
const { getSeasonalContext, SEASONS, OVERLAYS } = require('../services/ai/seasonalEngine');
const { getProfile: getPropertyProfile } = require('../services/ai/propertyIntelligenceService');
const areaTrend = require('../services/propertyRecords/areaTrend');
const homeValueCard = require('../services/homeValueCard');
const intelligenceAuthority = require('../services/homeDashboardService');

/**
 * GET /api/homes/:id/health-score
 * Returns composite 0-100 health score with per-dimension breakdown.
 */
router.get('/:id/health-score', verifyToken, async (req, res) => {
  res.set('Cache-Control', 'private, no-store');
  try {
    const { id: homeId } = req.params;
    const userId = req.user.id;

    const result = await intelligenceAuthority.withCurrentAccess({ homeId, actorId: userId }, async (access) => {
      if (!canReadHealthScore(access.permissions)) throw Object.assign(
        new Error('Home health requires access to the household records used in this score.'),
        { statusCode: 403, code: 'HOME_HEALTH_PERMISSION_REQUIRED' },
      );
      const force = req.query.force === 'true';
      return getHealthScore(homeId, { force });
    });
    res.json(result);
  } catch (err) {
    if (err.code?.startsWith('HOME_DASHBOARD_')) return intelligenceAuthority.sendError(res, err);
    if (err.code === 'HOME_HEALTH_PERMISSION_REQUIRED') return res.status(403).json({ error: err.message, code: err.code });
    logger.error('Health score error', { error: err.message, homeId: req.params.id });
    res.status(err.statusCode || 503).json({ error: 'Current home health could not be computed.', code: 'HOME_HEALTH_UNAVAILABLE' });
  }
});

/**
 * GET /api/homes/:id/seasonal-checklist
 * Returns checklist items for the current season, creating them if needed.
 */
router.get('/:id/seasonal-checklist', verifyToken, async (req, res) => {
  res.set('Cache-Control', 'private, no-store');
  try {
    const { id: homeId } = req.params;
    const userId = req.user.id;

    const result = await intelligenceAuthority.withCurrentAccess({ homeId, actorId: userId }, async () => {
      const { data: seasonHome, error: seasonError } = await supabaseAdmin
        .from('Home').select('state, map_center_lat, map_center_lng').eq('id', homeId).maybeSingle();
      if (seasonError || !seasonHome) throw new Error('Current Home season could not be loaded.');
      const seasonalCtx = getSeasonalContext({ state: seasonHome.state,
        latitude: seasonHome.map_center_lat, longitude: seasonHome.map_center_lng });
      const seasonKey = seasonalCtx.checklist_season;
      const year = seasonalCtx.year;
      const seasonDef = SEASONS[seasonKey] || OVERLAYS[seasonKey] || {};

      const result = await getOrCreateChecklist(homeId, seasonKey, year, { includePrevious: true });
      const items = result.items || result; // backward compat if includePrevious wasn't used
      const carryover = result.carryover || [];
      const completed = items.filter(i => i.status === 'completed' || i.status === 'skipped' || i.status === 'hired').length;

      const response = {
        season: { key: seasonKey || 'none', label: seasonDef.label || 'Home care' },
        items,
        progress: {
          total: items.length,
          completed,
          percentage: items.length > 0 ? Math.round((completed / items.length) * 100) : 0,
        },
      };

      // Include carryover from previous season (incomplete items only)
      if (carryover.length > 0) {
        const prevSeasonKey = carryover[0].season_key;
        const prevSeasonDef = SEASONS[prevSeasonKey] || {};
        response.carryover = {
          season: { key: prevSeasonKey, label: prevSeasonDef.label || prevSeasonKey },
          items: carryover,
        };
      }

      return response;
    });
    res.json(result);
  } catch (err) {
    if (err.code?.startsWith('HOME_DASHBOARD_')) return intelligenceAuthority.sendError(res, err);
    logger.error('Seasonal checklist error', { error: err.message, homeId: req.params.id });
    res.status(503).json({ error: 'Current seasonal checklist could not be loaded. Please retry.', code: 'HOME_CHECKLIST_UNAVAILABLE' });
  }
});

/**
 * GET /api/homes/:id/seasonal-checklist/history
 * Returns all past checklists grouped by season_key + year.
 */
router.get('/:id/seasonal-checklist/history', verifyToken, async (req, res) => {
  res.set('Cache-Control', 'private, no-store');
  try {
    const { id: homeId } = req.params;
    const userId = req.user.id;

    const result = await intelligenceAuthority.withCurrentAccess({ homeId, actorId: userId }, async () => {
      const history = await getChecklistHistory(homeId);
      return { checklists: history };
    });
    res.json(result);
  } catch (err) {
    if (err.code?.startsWith('HOME_DASHBOARD_')) return intelligenceAuthority.sendError(res, err);
    logger.error('Checklist history error', { error: err.message, homeId: req.params.id });
    res.status(503).json({ error: 'Current checklist history could not be loaded. Please retry.', code: 'HOME_CHECKLIST_UNAVAILABLE' });
  }
});

const updateChecklistItemSchema = Joi.object({
  status: Joi.string().valid('completed', 'skipped').required(),
});

/**
 * PATCH /api/homes/:id/seasonal-checklist/:itemId
 * Update a checklist item's status.
 */
router.patch('/:id/seasonal-checklist/:itemId', verifyToken, validate(updateChecklistItemSchema), async (req, res) => {
  try {
    const { id: homeId, itemId } = req.params;
    const userId = req.user.id;

    const access = await checkHomePermission(homeId, userId, 'home.edit');
    if (!access.hasAccess) return res.status(403).json({ error: 'No permission to edit this home' });

    const updated = await updateChecklistItem(homeId, itemId, req.body.status, userId);
    invalidateHealthScoreCache(homeId);
    if (!updated) return res.status(404).json({ error: 'Checklist item not found' });

    res.json(updated);
  } catch (err) {
    logger.error('Checklist item update error', { error: err.message, itemId: req.params.itemId });
    res.status(err.statusCode || 503).json({ error: err.message || 'The checklist change could not be confirmed.',
      code: err.code || 'HOME_CHECKLIST_UNAVAILABLE' });
  }
});

const hireChecklistItemSchema = Joi.object({
  gig_id: Joi.string().uuid().required(),
});

/**
 * POST /api/homes/:id/seasonal-checklist/:itemId/hire
 * Link the task a member just posted for a checklist item and mark it hired.
 */
router.post('/:id/seasonal-checklist/:itemId/hire', verifyToken, validate(hireChecklistItemSchema), async (req, res) => {
  res.set('Cache-Control', 'private, no-store');
  try {
    const { id: homeId, itemId } = req.params;
    const userId = req.user.id;
    if ([homeId, itemId].some(id => Joi.string().uuid().validate(id).error)) {
      return res.status(400).json({ error: 'Invalid checklist item.', code: 'HOME_CHECKLIST_INVALID' });
    }

    const access = await checkHomePermission(homeId, userId, 'home.edit');
    if (!access.hasAccess) return res.status(403).json({ error: 'No permission to edit this home' });

    const { item, changed } = await linkGigToChecklist(homeId, itemId, req.body.gig_id, userId);
    if (changed) {
      invalidateHealthScoreCache(homeId);
      await writeAuditLog(homeId, userId, 'home_checklist_updated', 'HomeSeasonalChecklistItem', itemId,
        { status: 'hired', gig_id: item.gig_id });
    }
    res.json(item);
  } catch (err) {
    logger.error('Checklist hire link error', { error: err.message, itemId: req.params.itemId });
    res.status(err.statusCode || 503).json({ error: err.statusCode ? err.message : 'The checklist link could not be confirmed.',
      code: err.code || 'HOME_CHECKLIST_UNAVAILABLE' });
  }
});

/**
 * GET /api/homes/:id/bill-trends
 * Returns bill time series grouped by type, plus neighborhood benchmarks.
 */
router.get('/:id/bill-trends', verifyToken, async (req, res) => {
  try {
    const { id: homeId } = req.params;
    const userId = req.user.id;

    // Finance permission check (same pattern as dashboard)
    const access = await checkHomePermission(homeId, userId, 'home.view');
    if (!access.hasAccess) return res.status(403).json({ error: 'No access to this home' });

    const { getUserAccess } = require('../utils/homePermissions');
    const myAccess = await getUserAccess(homeId, userId);
    const perms = new Set(myAccess.permissions || []);
    const canFinance = perms.has('finance.view');
    if (!canFinance) return res.status(403).json({ error: 'No finance access' });

    const { currencyCode, getHomeBillComparison, asBillTrendData, asLegacyBillTrendData } = require('../services/homeBillComparisonService');
    const format = req.query.format ?? '1';
    if (!['1', '2'].includes(format)) return res.status(400).json({ error: 'Unsupported bill comparison format.' });
    if (format === '1' && currencyCode(req.query.currency) !== 'USD') {
      return res.status(400).json({ error: 'Update the app to choose a bill comparison currency.' });
    }
    const snapshot = await getHomeBillComparison(homeId, userId, req.query.currency);
    if (!snapshot.can_view_finance) return res.status(403).json({ error: 'No finance access' });
    const payload = format === '2' ? asBillTrendData(snapshot) : asLegacyBillTrendData(snapshot);
    res.setHeader('Cache-Control', 'private, no-store');
    // `as_of` is when this read ran: it stays in the body and out of the ETag, so an unchanged comparison answers 304.
    res.setHeader('ETag', stableEtag(payload));
    res.json(payload);
  } catch (err) {
    logger.error('Bill trends error', { error: err.message, homeId: req.params.id });
    res.status(err.statusCode || 503).json({ error: err.statusCode ? err.message : 'Current bill trends could not be loaded.', code: err.code || 'HOME_BILLS_UNAVAILABLE' });
  }
});

const { describeHomeActivity } = require('../utils/homeActivityLabels');

/**
 * GET /api/homes/:id/timeline
 * Paginated home activity timeline from HomeAuditLog, in the HomeTimelineItem
 * shape the dashboard renders: a readable description and the actor's name.
 */
router.get('/:id/timeline', verifyToken, async (req, res) => {
  try {
    const { id: homeId } = req.params;
    const userId = req.user.id;

    const access = await checkHomePermission(homeId, userId, 'members.manage');
    if (!access.hasAccess) return res.status(403).json({ error: 'No access to this home' });

    const page = Math.max(1, parseInt(req.query.page, 10) || 1);
    const limit = Math.min(50, Math.max(1, parseInt(req.query.limit, 10) || 20));
    const offset = (page - 1) * limit;

    // Launch cut #7 (household extras): activity about cut records is left out.
    const [dataRes, countRes] = await Promise.allSettled([
      excludeHiddenHomeActivity(supabaseAdmin
        .from('HomeAuditLog')
        .select('id, action, actor_user_id, target_type, target_id, metadata, created_at, actor:actor_user_id(id, username, name, first_name, middle_name, last_name)')
        .eq('home_id', homeId))
        // Rows written in one transaction share created_at; id breaks the tie
        // so offset pages neither repeat nor skip a row.
        .order('created_at', { ascending: false })
        .order('id', { ascending: false })
        .range(offset, offset + limit - 1),
      excludeHiddenHomeActivity(supabaseAdmin
        .from('HomeAuditLog')
        .select('id', { count: 'exact', head: true })
        .eq('home_id', homeId)),
    ]);

    if ([dataRes, countRes].some(result => result.status !== 'fulfilled' || !result.value || result.value.error)) {
      return res.status(503).json({ error: 'Current home activity could not be loaded.', code: 'HOME_TIMELINE_UNAVAILABLE' });
    }
    const rows = await homeClaimRoutingService.withoutClaimants(dataRes.value.data);
    const total = (countRes.status === 'fulfilled' ? countRes.value.count : null) ?? 0;
    // Actors go by the Local Profile name they show neighbors (services/chatPeople.js).
    const people = await loadChatPeople(rows.map(row => row.actor?.id));
    const items = rows.map(row => ({
      id: row.id,
      action: row.action,
      description: describeHomeActivity(row),
      actor_id: row.actor_user_id || null,
      actor_name: row.actor ? chatPersonRow({ ...row.actor, name: displayNameFromUser(row.actor) }, people).name : null,
      metadata: row.metadata || {},
      created_at: row.created_at,
    }));

    res.json({
      items,
      total,
      page,
      hasMore: offset + items.length < total,
    });
  } catch (err) {
    logger.error('Timeline error', { error: err.message, homeId: req.params.id });
    res.status(500).json({ error: 'Failed to fetch timeline' });
  }
});

const NO_PROPERTY_VALUE = Object.freeze({
  estimated_value: null,
  value_range_low: null,
  value_range_high: null,
  value_confidence: null,
  zip_median_sale_price_trend: null,
  year_built: null,
  sqft: null,
  last_updated: null,
  source: 'unavailable',
});

/**
 * GET /api/homes/:id/property-value
 * The Home's value is its confirmed owner's, as on Place. Anyone else who can open the Home gets an answer with no
 * value (not a refusal: apps in the stores re-read the Home's access on a 403).
 */
router.get('/:id/property-value', verifyToken, async (req, res) => {
  res.set('Cache-Control', 'private, no-store');
  try {
    const { id: homeId } = req.params;
    const userId = req.user.id;

    const result = await intelligenceAuthority.withCurrentAccess({ homeId, actorId: userId }, async (access) => {
      if (!access.isOwner) return NO_PROPERTY_VALUE;
      const { profile, source, lookup } = await getPropertyProfile(homeId);

      if (source === 'error') throw Object.assign(new Error('Current property information could not be loaded.'),
        { statusCode: 503, code: 'HOME_PROPERTY_UNAVAILABLE' });
      if (!profile) return NO_PROPERTY_VALUE;

      const wanted = recordVocabulary.wantsRecordVocabulary(req);
      const trend = profile.area ? await areaTrend.lookup(profile.area) : null;
      return recordVocabulary.propertyValue({
        estimated_value: profile.estimated_value || null,
        value_range_low: profile.value_range_low || null,
        value_range_high: profile.value_range_high || null,
        value_confidence: profile.value_confidence || null,
        zip_median_sale_price_trend: profile.zip_median_sale_price_trend || areaTrend.oldBuildDirection(trend),
        year_built: profile.year_built || null,
        sqft: profile.sqft || null,
        // A value estimate kept after a refresh found nothing newer says when ATTOM gave it.
        last_updated: profile.value_as_of || profile.cached_at || null,
        source,
      }, profile, wanted, wanted ? homeValueCard.build(profile, { trend, lookup, neighborhood: await areaTrend.neighborhood(profile.area || {}) }) : null);
    });
    res.json(result);
  } catch (err) {
    if (err.code?.startsWith('HOME_DASHBOARD_')) return intelligenceAuthority.sendError(res, err);
    logger.error('Property value error', { error: err.message, homeId: req.params.id });
    res.status(503).json({ error: 'Current property information could not be loaded. Please retry.', code: 'HOME_PROPERTY_UNAVAILABLE' });
  }
});

/**
 * The Home Money Check's appeal packet (services/appealPacket.js): for the Home's confirmed owner, where the county is
 * on the switch file's appeal_packet list and what its boards count points to a lower value. Off everywhere until then. It is
 * bought once for a Home and a county value year. What a person sees of it is on Tax appeal (GET /api/tax-appeal).
 *
 * GET  /api/homes/:id/appeal-packet            what the packet holds, its price and whether this person has bought it;
 *                                              { available: false } to anyone else (websites before December 26, 2026)
 * POST /api/homes/:id/appeal-packet/checkout   a Stripe Checkout page for it ({ request_id, notice_date? }): { url, reference }
 * POST /api/homes/:id/appeal-packet/confirm    back from that page ({ reference }): record it once Stripe says it was paid.
 *                                              `duplicate`: they had it already, and this payment was given back
 * GET  /api/homes/:id/appeal-packet/pdf        the packet, for the person who bought it (?value_year=: which year's)
 */
const appealPacketError = (res, err, homeId) => {
  if (err.code?.startsWith('APPEAL_PACKET_') && err.status) return res.status(err.status).json({ error: err.message, code: err.code });
  logger.error('Appeal packet error', { error: err.message, homeId });
  return res.status(503).json({ error: 'The packet could not be loaded. Please retry.', code: 'APPEAL_PACKET_UNAVAILABLE' });
};
const NO_APPEAL_PACKET = { error: 'There is no packet for this home.', code: 'APPEAL_PACKET_NONE' };
const noticeDate = Joi.string().pattern(/^\d{4}-\d{2}-\d{2}$/).allow(null);

router.get('/:id/appeal-packet', verifyToken, async (req, res) => {
  res.set('Cache-Control', 'private, no-store');
  try {
    const packet = await appealPacket.forOwner(req.params.id, req.user.id);
    if (!packet.ok) return res.json({ available: false });
    return res.json({ ...appealPacket.summary(packet), purchased: await appealPacket.purchased(packet, req.user.id) });
  } catch (err) {
    return appealPacketError(res, err, req.params.id);
  }
});

router.post('/:id/appeal-packet/checkout', verifyToken, validate(Joi.object({ request_id: Joi.string().uuid().required(), notice_date: noticeDate })), async (req, res) => {
  res.set('Cache-Control', 'private, no-store');
  try {
    const packet = await appealPacket.forOwner(req.params.id, req.user.id, { noticeDate: req.body.notice_date });
    if (!packet.ok) return res.status(404).json(NO_APPEAL_PACKET);
    return res.json(await appealPacket.checkout(packet, req.user.id, req.body.request_id, { surface: clientSurface(req), email: req.user.email }));
  } catch (err) {
    return appealPacketError(res, err, req.params.id);
  }
});

router.post('/:id/appeal-packet/confirm', verifyToken, validate(Joi.object({ reference: Joi.string().max(300).required() })), async (req, res) => {
  res.set('Cache-Control', 'private, no-store');
  try {
    const bought = await appealPacket.confirm(req.body.reference, req.user.id);
    if (bought.home_id !== req.params.id) return res.status(403).json({ error: 'This purchase is for another home.', code: 'APPEAL_PACKET_NOT_YOURS' });
    const packet = await appealPacket.forOwner(req.params.id, req.user.id);
    const { duplicate } = bought;
    if (!packet.ok) return res.json({ available: false, duplicate });
    return res.json({ ...appealPacket.summary(packet), purchased: await appealPacket.purchased(packet, req.user.id), duplicate });
  } catch (err) {
    return appealPacketError(res, err, req.params.id);
  }
});

router.get('/:id/appeal-packet/pdf', verifyToken, async (req, res) => {
  res.set('Cache-Control', 'private, no-store');
  try {
    const asked = typeof req.query.value_year === 'string' && /^\d{1,4}$/.test(req.query.value_year) ? Number(req.query.value_year) : null;
    const packet = await appealPacket.pdfFor(req.params.id, req.user.id, asked);
    if (!packet) return res.status(402).json({ error: 'Buy the packet to download it.', code: 'APPEAL_PACKET_UNPAID' });
    res.set({ 'Content-Type': 'application/pdf', 'Content-Disposition': `attachment; filename="${packet.name}"`, 'Content-Length': String(packet.file.length) });
    return res.send(packet.file);
  } catch (err) {
    return appealPacketError(res, err, req.params.id);
  }
});

module.exports = router;
