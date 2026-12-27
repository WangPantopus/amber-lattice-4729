/**
 * AI Draft Schemas — JSON Schema definitions for structured AI outputs.
 *
 * These schemas enforce that AI responses conform to the shapes expected by
 * the existing Joi validation in gig / listing / post routes.  They are used
 * with:
 *   1.  Claude structured outputs (`output_config.format`) after toClaudeSchema()
 *       reduces them to the subset the API accepts.
 *   2.  Server-side validation (Ajv, against the full schemas below, which keep
 *       the length and range limits the API itself can't enforce) before
 *       returning to the client.
 */
const Ajv = require('ajv');
const addFormats = require('ajv-formats');

const ajv = new Ajv({ allErrors: true, coerceTypes: false });
addFormats(ajv);

// ─── Gig Draft Schema ──────────────────────────────────────────────────────

const gigDraftJsonSchema = {
  type: 'object',
  properties: {
    title:                { type: 'string', minLength: 3, maxLength: 255 },
    description:          { type: 'string', minLength: 5 },
    price:                { type: ['number', 'null'], minimum: 0 },
    category:             { type: ['string', 'null'], maxLength: 100 },
    is_urgent:            { type: ['boolean', 'null'] },
    tags:                 { type: 'array', items: { type: 'string' }, maxItems: 5 },
    schedule_type:        { type: ['string', 'null'], enum: ['asap', 'today', 'scheduled', 'flexible', null] },
    pay_type:             { type: ['string', 'null'], enum: ['fixed', 'hourly', 'offers', null] },
    estimated_duration:   { type: ['number', 'null'], minimum: 0 },
    cancellation_policy:  { type: ['string', 'null'], enum: ['flexible', 'standard', 'strict', null] },
    special_instructions: { type: ['string', 'null'] },
    access_notes:         { type: ['string', 'null'] },
    required_tools:       { type: ['string', 'null'] },
    location_preferences: {
      type: ['object', 'null'],
      properties: {
        visibility_scope:   { type: 'string', enum: ['neighborhood', 'city', 'radius', 'global'] },
        location_precision: { type: 'string', enum: ['exact_place', 'approx_area', 'neighborhood_only', 'none'] },
        reveal_policy:      { type: 'string', enum: ['public', 'after_interest', 'after_assignment', 'never_public'] },
      },
      required: ['visibility_scope', 'location_precision', 'reveal_policy'],
      additionalProperties: false,
    },
    clarifying_questions: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          id:       { type: 'string' },
          question: { type: 'string' },
        },
        required: ['id', 'question'],
        additionalProperties: false,
      },
    },
  },
  required: ['title', 'description'],
  additionalProperties: false,
};

// ─── Listing Draft Schema ──────────────────────────────────────────────────

const listingDraftJsonSchema = {
  type: 'object',
  properties: {
    title:              { type: 'string', minLength: 3, maxLength: 255 },
    description:        { type: 'string', maxLength: 5000 },
    price:              { type: ['number', 'null'], minimum: 0 },
    isFree:             { type: 'boolean' },
    category:           { type: 'string', enum: ['electronics', 'furniture', 'clothing', 'sports', 'books', 'toys', 'tools', 'automotive', 'home_garden', 'collectibles', 'music', 'baby_kids', 'food_baked_goods', 'plants_garden', 'pet_supplies', 'arts_crafts', 'tickets_events', 'other'] },
    condition:          { type: ['string', 'null'], enum: ['new', 'like_new', 'good', 'fair', 'for_parts', null] },
    tags:               { type: 'array', items: { type: 'string' }, maxItems: 3 },
    listingType:        { type: 'string', enum: ['sell_item', 'free_item', 'wanted_request', 'rent_sublet', 'vehicle_sale', 'vehicle_rent', 'service_gig'] },
    deliveryAvailable:  { type: 'boolean' },
    meetupPreference:   { type: ['string', 'null'], enum: ['porch_pickup', 'public_meetup', 'flexible', null] },
    budgetMax:          { type: ['number', 'null'] },
    visibilityScope:    { type: 'string', enum: ['neighborhood', 'city', 'radius', 'global'] },
    locationPrecision:  { type: 'string', enum: ['exact_place', 'approx_area', 'neighborhood_only', 'none'] },
    clarifying_questions: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          id:       { type: 'string' },
          question: { type: 'string' },
        },
        required: ['id', 'question'],
        additionalProperties: false,
      },
    },
  },
  required: ['title'],
  additionalProperties: false,
};

// ─── Post Draft Schema ─────────────────────────────────────────────────────

const postDraftJsonSchema = {
  type: 'object',
  properties: {
    content:          { type: 'string', minLength: 1, maxLength: 5000 },
    title:            { type: ['string', 'null'], maxLength: 255 },
    postType:         { type: 'string', enum: ['general', 'event', 'alert', 'deal', 'ask_local', 'recommendation', 'lost_found', 'service_offer', 'announcement', 'personal_update', 'resources_howto', 'progress_wins'] },
    purpose:          { type: 'string', enum: ['ask', 'offer', 'heads_up', 'recommend', 'event', 'deal', 'story'] },
    visibility:       { type: 'string', enum: ['public', 'neighborhood', 'followers', 'private', 'city', 'radius', 'connections'] },
    tags:             { type: 'array', items: { type: 'string' }, maxItems: 3 },
    eventDate:        { type: ['string', 'null'] },
    eventEndDate:     { type: ['string', 'null'] },
    eventVenue:       { type: ['string', 'null'] },
    safetyAlertKind:  { type: ['string', 'null'] },
    lostFoundType:    { type: ['string', 'null'], enum: ['lost', 'found', null] },
    dealExpiresAt:    { type: ['string', 'null'] },
    clarifying_questions: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          id:       { type: 'string' },
          question: { type: 'string' },
        },
        required: ['id', 'question'],
        additionalProperties: false,
      },
    },
  },
  required: ['content'],
  additionalProperties: false,
};

// ─── Post Suggestion Schema ────────────────────────────────────────────────
// The composer's AI assist: every field the composer's forms take, from the
// person's photos, place and notes. A field the kind of post doesn't use is null.

// Posts to the nearby feed: the types and heads-up kinds that feed accepts from
// residents (routes/posts.js), so a draft never offers a post the server refuses.
const PLACE_POST_TYPES = ['ask_local', 'recommendation', 'event', 'lost_found', 'alert', 'deal', 'local_update', 'neighborhood_win', 'visitor_guide'];
const RESIDENT_ALERT_KINDS = ['road_hazard', 'power_outage', 'weather_damage', 'missing_pet', 'hazard', 'other'];
// The Ask form's category chips (service_category on the post).
const ASK_CATEGORIES = ['handyman', 'cleaning', 'advice', 'other'];

const postSuggestionJsonSchema = {
  type: 'object',
  properties: {
    title:            { type: ['string', 'null'], maxLength: 255, description: 'A short headline, or null when the kind of post has none' },
    body:             { type: 'string', maxLength: 5000, description: 'The post itself; empty only when there is nothing to write it from' },
    eventDate:        { type: ['string', 'null'], description: 'Events: when it starts, local time YYYY-MM-DDTHH:MM' },
    eventEndDate:     { type: ['string', 'null'], description: 'Events: when it ends, local time YYYY-MM-DDTHH:MM' },
    eventVenue:       { type: ['string', 'null'], maxLength: 255, description: 'Events: where it happens' },
    dealExpiresAt:    { type: ['string', 'null'], description: "Deals: the deal's last day, YYYY-MM-DD" },
    businessName:     { type: ['string', 'null'], maxLength: 255, description: 'Recommendations and deals: the business' },
    lostFoundType:    { type: ['string', 'null'], enum: ['lost', 'found', null] },
    lastSeenLocation: { type: ['string', 'null'], maxLength: 255, description: 'Lost and found: where it was lost or found' },
    lastSeenDate:     { type: ['string', 'null'], description: 'Lost and found: that day, YYYY-MM-DD' },
    safetyAlertKind:  { type: ['string', 'null'], enum: [...RESIDENT_ALERT_KINDS, null] },
    askCategory:      { type: ['string', 'null'], enum: [...ASK_CATEGORIES, null] },
    tags:             { type: 'array', items: { type: 'string', maxLength: 50 }, maxItems: 3 },
    note:             { type: ['string', 'null'], maxLength: 300, description: 'One short sentence for the person, or null' },
  },
  required: ['body'],
  additionalProperties: false,
};

// ─── Mail Summary Schema ───────────────────────────────────────────────────

const mailSummaryJsonSchema = {
  type: 'object',
  properties: {
    summary: { type: 'string' },
    key_facts: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          field: { type: 'string' },
          value: { type: 'string' },
        },
        required: ['field', 'value'],
        additionalProperties: false,
      },
    },
    recommended_actions: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          type:     { type: 'string', enum: ['pay', 'remind', 'file', 'create_task', 'acknowledge', 'dispute', 'share_household', 'forward'] },
          title:    { type: 'string' },
          reason:   { type: ['string', 'null'] },
          metadata: { type: ['string', 'null'] },
        },
        required: ['type', 'title', 'reason', 'metadata'],
        additionalProperties: false,
      },
    },
    urgency: { type: 'string', enum: ['none', 'due_soon', 'overdue', 'time_sensitive'] },
  },
  required: ['summary', 'urgency'],
  additionalProperties: false,
};

// ─── Place Brief Schema ────────────────────────────────────────────────────

const placeBriefJsonSchema = {
  type: 'object',
  properties: {
    summary: { type: 'string' },
    headlines: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          type:     { type: 'string', enum: ['weather', 'traffic', 'civic', 'utility'] },
          title:    { type: 'string', maxLength: 120 },
          severity: { type: 'string', enum: ['low', 'moderate', 'high', 'critical'] },
          detail:   { type: ['string', 'null'] },
          action:   { type: ['string', 'null'] },
        },
        required: ['type', 'title', 'severity', 'detail', 'action'],
        additionalProperties: false,
      },
      maxItems: 5,
    },
    overall_status: { type: 'string', enum: ['all_clear', 'advisory', 'warning', 'critical'] },
  },
  required: ['summary', 'headlines', 'overall_status'],
  additionalProperties: false,
};

// ─── Support Train Draft Schema ───────────────────────────────────────────

const supportTrainDraftJsonSchema = {
  type: 'object',
  properties: {
    story:                    { type: 'string', maxLength: 500 },
    recipient_summary:        { type: 'string' },
    support_modes_requested:  {
      type: 'array',
      items: { type: 'string', enum: ['meal', 'takeout', 'groceries', 'gift_funds'] },
    },
    suggested_duration_days:  { type: ['integer', 'null'] },
    suggested_schedule:       { type: 'string', enum: ['every_dinner', 'mwf_dinners', 'every_lunch', 'weekly_groceries', 'custom'] },
    dietary_restrictions:     { type: 'array', items: { type: 'string' } },
    dietary_preferences:      { type: 'array', items: { type: 'string' } },
    household_size:           { type: ['integer', 'null'] },
    preferred_dropoff_window: {
      type: ['object', 'null'],
      properties: {
        start_time: { type: ['string', 'null'] },
        end_time:   { type: ['string', 'null'] },
      },
      required: ['start_time', 'end_time'],
      additionalProperties: false,
    },
    contactless_preferred:    { type: 'boolean' },
    special_instructions:     { type: ['string', 'null'] },
    summary_chips:            { type: 'array', items: { type: 'string' }, maxItems: 10 },
    missing_required_fields:  {
      type: 'array',
      items: { type: 'string', enum: ['recipient', 'address', 'dropoff_window', 'restrictions', 'co_organizer', 'support_modes'] },
    },
  },
  required: ['story', 'recipient_summary', 'support_modes_requested', 'suggested_schedule', 'dietary_restrictions', 'dietary_preferences', 'contactless_preferred', 'summary_chips', 'missing_required_fields'],
  additionalProperties: false,
};

// ─── Strict variants for structured output ───────────────────────────────
// Every property key is in `required` (optional fields are nullable), so the
// model always states each one and the schema has no optional parameters,
// which the API caps at 24 per request.

// ─── Pickup Schedule Reading (a hauler's flyer, for the pickup editor) ─────

const pickupScheduleJsonSchema = {
  type: 'object',
  properties: {
    garbage_weekday:     { type: ['string', 'null'], enum: ['MO', 'TU', 'WE', 'TH', 'FR', 'SA', 'SU', null] },
    recycling_frequency: { type: ['string', 'null'], enum: ['weekly', 'biweekly', 'none', null] },
    recycling_next_date: { type: ['string', 'null'], pattern: '^\\d{4}-\\d{2}-\\d{2}$' },
    note:                { type: ['string', 'null'], maxLength: 300 },
  },
  required: ['garbage_weekday', 'recycling_frequency', 'recycling_next_date', 'note'],
  additionalProperties: false,
};

// ─── Radon Result Reading (a lab report, for the Today radon sheet) ──────────

const radonResultJsonSchema = {
  type: 'object',
  properties: {
    result_value:    { type: ['number', 'null'], minimum: 0 },
    result_unit:     { type: ['string', 'null'], enum: ['pCi/L', 'Bq/m3', null] },
    below_limit:     { type: 'boolean' },
    test_start_date: { type: ['string', 'null'], pattern: '^\\d{4}-\\d{2}-\\d{2}$' },
    test_end_date:   { type: ['string', 'null'], pattern: '^\\d{4}-\\d{2}-\\d{2}$' },
    test_kind:       { type: ['string', 'null'], enum: ['short_term', 'long_term', null] },
    lab:             { type: ['string', 'null'], maxLength: 120 },
    note:            { type: ['string', 'null'], maxLength: 300 },
  },
  required: ['result_value', 'result_unit', 'below_limit', 'test_start_date', 'test_end_date', 'test_kind', 'lab', 'note'],
  additionalProperties: false,
};

const gigDraftJsonSchemaStrict = {
  ...gigDraftJsonSchema,
  required: Object.keys(gigDraftJsonSchema.properties),
};

const listingDraftJsonSchemaStrict = {
  ...listingDraftJsonSchema,
  required: Object.keys(listingDraftJsonSchema.properties),
};

const postDraftJsonSchemaStrict = {
  ...postDraftJsonSchema,
  required: Object.keys(postDraftJsonSchema.properties),
};

// Posts to the nearby feed take only PLACE_POST_TYPES and RESIDENT_ALERT_KINDS (above).
const postDraftPlaceJsonSchemaStrict = {
  ...postDraftJsonSchemaStrict,
  properties: {
    ...postDraftJsonSchemaStrict.properties,
    postType: { type: 'string', enum: PLACE_POST_TYPES },
    safetyAlertKind: { type: ['string', 'null'], enum: [...RESIDENT_ALERT_KINDS, null] },
  },
};

const postSuggestionJsonSchemaStrict = {
  ...postSuggestionJsonSchema,
  required: Object.keys(postSuggestionJsonSchema.properties),
};

const mailSummaryJsonSchemaStrict = {
  ...mailSummaryJsonSchema,
  required: Object.keys(mailSummaryJsonSchema.properties),
};

const placeBriefJsonSchemaStrict = {
  ...placeBriefJsonSchema,
  required: Object.keys(placeBriefJsonSchema.properties),
};

const supportTrainDraftJsonSchemaStrict = {
  ...supportTrainDraftJsonSchema,
  required: Object.keys(supportTrainDraftJsonSchema.properties),
};

const pickupScheduleJsonSchemaStrict = {
  ...pickupScheduleJsonSchema,
  required: Object.keys(pickupScheduleJsonSchema.properties),
};

const radonResultJsonSchemaStrict = {
  ...radonResultJsonSchema,
  required: Object.keys(radonResultJsonSchema.properties),
};

// ─── Claude structured-output schemas ──────────────────────────────────────
// `output_config.format` takes a subset of JSON Schema: no numeric or
// string-length limits, no array limit beyond minItems 0/1, and every object
// closed with additionalProperties: false. A nullable field written as
// `type: [X, 'null']` is sent as anyOf, the form the API documents. Limits the
// API can't enforce move into the field's description so the model still sees
// them; the Ajv validators below keep enforcing them on the reply.

const UNSUPPORTED_KEYWORDS = [
  'minLength', 'maxLength', 'pattern',
  'minimum', 'maximum', 'exclusiveMinimum', 'exclusiveMaximum', 'multipleOf',
  'maxItems', 'uniqueItems',
];

function toClaudeSchema(schema) {
  const node = { ...schema };

  const limits = [];
  for (const keyword of UNSUPPORTED_KEYWORDS) {
    if (node[keyword] !== undefined) {
      limits.push(`${keyword}: ${JSON.stringify(node[keyword])}`);
      delete node[keyword];
    }
  }
  if (node.minItems !== undefined && node.minItems > 1) {
    limits.push(`minItems: ${node.minItems}`);
    delete node.minItems;
  }
  if (limits.length) {
    node.description = [node.description, `{${limits.join(', ')}}`].filter(Boolean).join(' ');
  }

  if (node.properties) {
    node.properties = Object.fromEntries(
      Object.entries(node.properties).map(([key, value]) => [key, toClaudeSchema(value)]),
    );
    node.additionalProperties = false;
  }
  if (node.items) node.items = toClaudeSchema(node.items);
  if (node.anyOf) node.anyOf = node.anyOf.map(toClaudeSchema);

  if (Array.isArray(node.type)) {
    const { description, type: types, ...rest } = node;
    const branches = types.filter((t) => t !== 'null').map((t) => ({
      type: t,
      ...rest,
      // null is its own branch, not a member of the typed branch's enum.
      ...(Array.isArray(rest.enum) ? { enum: rest.enum.filter((value) => value !== null) } : {}),
    }));
    if (types.includes('null')) branches.push({ type: 'null' });
    if (branches.length === 1) return description ? { ...branches[0], description } : branches[0];
    return { ...(description ? { description } : {}), anyOf: branches };
  }
  return node;
}

// Real-world dispatch's optional enrichment of a draft (dispatchEnrich.js): a category key from the server's own
// table (checked against it there), what a business needs to quote, and how soon. The rules decide without it.
const dispatchEnrichJsonSchemaStrict = {
  type: 'object',
  properties: {
    category: { type: 'string', maxLength: 40 },
    summary: { type: 'string', maxLength: 500 },
    urgency: { type: 'string', enum: ['emergency', 'soon', 'flexible', 'unknown'] },
  },
  required: ['category', 'summary', 'urgency'],
  additionalProperties: false,
};

// 2C's two goods hooks (goodsAssist.js): an item drafted from its photos, and a buyer's question answered from the
// item's own facts. Categories and conditions are checked against the server's lists there.
const goodsItemDraftJsonSchemaStrict = {
  type: 'object',
  properties: {
    title: { type: 'string', maxLength: 120 },
    category: { type: 'string', maxLength: 40 },
    condition: { type: 'string', enum: ['new', 'like_new', 'good', 'fair', 'for_parts', 'unknown'] },
    description: { type: 'string', maxLength: 600 },
    brand: { type: 'string', maxLength: 80 },
    model: { type: 'string', maxLength: 80 },
    facts: {
      type: 'array',
      maxItems: 12,
      items: {
        type: 'object',
        properties: { label: { type: 'string', maxLength: 40 }, value: { type: 'string', maxLength: 120 } },
        required: ['label', 'value'],
        additionalProperties: false,
      },
    },
  },
  required: ['title', 'category', 'condition', 'description', 'brand', 'model', 'facts'],
  additionalProperties: false,
};
const goodsItemAnswerJsonSchemaStrict = {
  type: 'object',
  properties: {
    answered: { type: 'boolean' },
    answer: { type: 'string', maxLength: 300 },
  },
  required: ['answered', 'answer'],
  additionalProperties: false,
};

const claudeSchemas = {
  dispatchEnrich: toClaudeSchema(dispatchEnrichJsonSchemaStrict),
  goodsItemDraft: toClaudeSchema(goodsItemDraftJsonSchemaStrict),
  goodsItemAnswer: toClaudeSchema(goodsItemAnswerJsonSchemaStrict),
  gigDraft: toClaudeSchema(gigDraftJsonSchemaStrict),
  listingDraft: toClaudeSchema(listingDraftJsonSchemaStrict),
  postDraft: toClaudeSchema(postDraftJsonSchemaStrict),
  postDraftPlace: toClaudeSchema(postDraftPlaceJsonSchemaStrict),
  postSuggestion: toClaudeSchema(postSuggestionJsonSchemaStrict),
  mailSummary: toClaudeSchema(mailSummaryJsonSchemaStrict),
  placeBrief: toClaudeSchema(placeBriefJsonSchemaStrict),
  supportTrainDraft: toClaudeSchema(supportTrainDraftJsonSchemaStrict),
  pickupSchedule: toClaudeSchema(pickupScheduleJsonSchemaStrict),
  radonResult: toClaudeSchema(radonResultJsonSchemaStrict),
};

// ─── Compile validators ────────────────────────────────────────────────────

const validateGigDraft     = ajv.compile(gigDraftJsonSchema);
const validateListingDraft = ajv.compile(listingDraftJsonSchema);
const validatePostDraft    = ajv.compile(postDraftJsonSchema);
const validatePostSuggestion = ajv.compile(postSuggestionJsonSchema);
const validateMailSummary  = ajv.compile(mailSummaryJsonSchema);
const validatePlaceBrief            = ajv.compile(placeBriefJsonSchema);
const validateSupportTrainDraft    = ajv.compile(supportTrainDraftJsonSchema);
const validatePickupSchedule       = ajv.compile(pickupScheduleJsonSchema);
const validateRadonResult          = ajv.compile(radonResultJsonSchema);

module.exports = {
  PLACE_POST_TYPES,
  RESIDENT_ALERT_KINDS,
  ASK_CATEGORIES,

  // Schemas sent to Claude as `output_config.format.schema`
  claudeSchemas,
  toClaudeSchema,

  // JSON Schemas (the full limits; the Strict variants list every property as required)
  gigDraftJsonSchema,
  gigDraftJsonSchemaStrict,
  listingDraftJsonSchema,
  listingDraftJsonSchemaStrict,
  postDraftJsonSchema,
  postDraftJsonSchemaStrict,
  postSuggestionJsonSchema,
  postSuggestionJsonSchemaStrict,
  mailSummaryJsonSchema,
  mailSummaryJsonSchemaStrict,
  placeBriefJsonSchema,
  placeBriefJsonSchemaStrict,
  supportTrainDraftJsonSchema,
  supportTrainDraftJsonSchemaStrict,
  pickupScheduleJsonSchema,
  pickupScheduleJsonSchemaStrict,
  radonResultJsonSchema,
  radonResultJsonSchemaStrict,

  // Compiled validators (for server-side validation)
  validateGigDraft,
  validateListingDraft,
  validatePostDraft,
  validatePostSuggestion,
  validateMailSummary,
  validatePlaceBrief,
  validateSupportTrainDraft,
  validatePickupSchedule,
  validateRadonResult,
};
