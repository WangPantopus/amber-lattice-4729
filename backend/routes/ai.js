/**
 * AI Agent Routes — endpoints for the Pantopus AI assistant.
 *
 * Endpoints:
 *   GET  /health                 — Health check
 *   POST /chat                   — Streaming chat agent (SSE)
 *   POST /draft/listing          — Single-turn listing draft
 *   POST /draft/post             — Single-turn post draft
 *   POST /draft/post-suggestion  — The composer's AI assist: the whole post from photos, place and notes
 *   POST /draft/pickup-schedule  — Pickup days from a flyer photo, for the Today editor
 *   POST /draft/radon-result     — Radon result from a lab report photo or PDF, for the Today radon sheet
 *   POST /draft/mail-opening    — Mail opening line suggestion
 *   POST /summarize/mail         — Mail summarization
 *   GET  /place-brief            — Place brief with external data
 *   GET  /property-profile       — Property intelligence profile
 *   GET  /pulse                  — Neighborhood Pulse (cold-start)
 *   GET  /conversations          — List user's AI conversations (?business_id=: the ones they had inside that business)
 *   GET  /conversations/:id/messages?cards= — One conversation's turns, with the cards the app can show
 *   DELETE /conversations        — Delete all they had inside a business, closed ones too (?business_id=, required)
 *   DELETE /conversations/:id    — Delete a conversation
 *   POST /nudges/:id/fewer       — "Fewer like this" on a nudge or the morning brief
 *   POST /cards/:cardId/state    — What ran on one of the person's cards (done or dismissed)
 *   GET|POST|DELETE /memory, PATCH|DELETE /memory/:id, POST /memory/reviewed — What Pantopus remembers
 *   GET  /needs-you              — What waits on the person, for Today and the assistant (?view=today: the simpler Today's)
 *   GET  /taken-care-of, GET /taken-care-of/earlier, POST /taken-care-of/pause|resume — What Pantopus does on its own
 *   GET|POST /follow-ups, DELETE /follow-ups/:id — Check-backs ("check back Thursday")
 *   GET  /glance/:topic          — Pickup, today or nearby in a few sentences, for Siri and the launcher
 *   GET|POST /rules, PATCH|DELETE /rules/:id — What Pantopus does for you (standing rules)
 *   GET  /business/visits/:bookingId/times, POST /business/visits/:bookingId/proposals — Another time for one visit of a business
 *   GET  /business/proposals/:id, POST /business/proposals/:id/approve|dismiss — That proposal, and the team member's answer
 *   POST /business/visit-moves/:cardId/ask — Ask the customers of several visits about the new times planned in Ask
 */
const express = require('express');
const Joi = require('joi');
const multer = require('multer');
const router = express.Router();

const verifyToken = require('../middleware/verifyToken');
const validate = require('../middleware/validate');
const { requireStepUp } = require('../middleware/stepUp');
const { aiChatLimiter, aiDraftLimiter } = require('../middleware/rateLimiter');
const { asyncHandler } = require('../errorHandler');
const { checkDraftBudget } = require('../services/ai/assistantBudget');
const agentService = require('../services/ai/agentService');
const { getAuthorizedMail } = require('../services/ai/mailAccess');
const { storeSummary } = require('../services/mailSummaries');
const { BusinessAskError } = require('../services/ai/businessAsk');
const nudgeEngine = require('../services/ai/nudges/engine');
const cardState = require('../services/ai/cardState');
const memory = require('../services/ai/memory');
const { needsYou } = require('../services/ai/needsYou');
const { needsYouToday } = require('../services/ai/needsYouToday');
const deals = require('../services/deals/instructions');
const shopCards = require('../services/ai/shopTools');
const { DealError, dealsOn, itemDealsOn, dealRoute, itemsOn, householdOn, OFF } = require('../services/deals/switches');
const household = () => require('../services/deals/household');
const homeRoute = (handler) => dealRoute(householdOn, OFF.household, handler);
// Either side's switches open these; each asks for its own inside (services/deals/instructions.js).
const dealsRoute = (handler) => dealRoute(async (user) => await dealsOn(user) || itemDealsOn(user), OFF.deals, handler);
const itemFacts = require('../services/deals/items/facts');
const takingCare = require('../services/ai/takingCare');
const pauses = require('../services/ai/pauses');
const { isFeatureEnabled } = require('../services/featureFlagService');
const followUps = require('../services/ai/followUps');
const { glance, GlanceError } = require('../services/ai/glance');
const rules = require('../services/ai/rules');
const radonReport = require('../services/ai/radonReport');
const postSuggestion = require('../services/ai/postSuggestion');
const aiSetting = require('../services/pulse/aiSetting');
const momentStore = require('../services/moments/momentStore');
const cardNote = require('../services/ai/cardNote');
const holidayCards = require('../services/holidayCards');
const { areLaunchFeaturesEnabled, cardImprovementsOn, cardEverydayOn } = require('../utils/featureFlags');
const { CHAT_MODEL, DRAFT_MODEL } = require('../config/anthropic');
const propertyIntelligenceService = require('../services/ai/propertyIntelligenceService');
const neighborhoodPulseComposer = require('../services/ai/neighborhoodPulseComposer');
const supabaseAdmin = require('../config/supabaseAdmin');
const logger = require('../utils/logger');
const { checkHomePermission } = require('../utils/homePermissions');
const { getRequestSessionScope } = require('../utils/requestSessionScope');

// Drafts stop with the assistant's off switch and at their daily ceilings (services/ai/assistantBudget.js). Runs
// before a draft's upload is read, so a refused draft costs nothing.
const draftBudget = asyncHandler(async (req, res, next) => {
  const blocked = await checkDraftBudget(req.user.id);
  if (blocked) return res.status(blocked.error === 'AI_DISABLED' ? 503 : 429).json(blocked);
  return next();
});

function aiErrorStatus(errorCode) {
  if (errorCode === 'AI_UNAVAILABLE') return 503;
  if (errorCode === 'AI_TIMEOUT') return 504;
  return 422;
}

// ─── Validation Schemas ─────────────────────────────────────────────────────

// The draft cards this app can show beyond the original ones (e.g. "pickup_schedule",
// "action", "link"). Unknown names are ignored, so older servers and newer apps get along.
// A phone with every part switched on lists 21; one name too many refused the whole message.
const cardsSchema = Joi.array().items(Joi.string().max(40)).max(40);

/** The same list on a GET, comma-separated (`?cards=pickup_schedule,action,link`). */
function cardsQuery(listed) {
  if (listed === undefined) return { value: [] };
  if (typeof listed !== 'string') return { error: new Error('cards must be a comma-separated list') };
  const names = listed.split(',').map((name) => name.trim()).filter(Boolean);
  const { error } = Joi.object({ cards: cardsSchema }).validate({ cards: names });
  return error ? { error } : { value: names };
}

const chatSchema = Joi.object({
  message: Joi.string().min(1).max(2000).required(),
  conversationId: Joi.string().uuid().optional(),
  coarseLocation: Joi.object({
    city: Joi.string().max(100),
    state: Joi.string().max(50),
  }).optional(),
  // The person's own uploads (POST /api/upload/ai-media hands back ai-photo: references) or image URLs.
  images: Joi.array().items(Joi.string().uri()).max(5).optional(),
  cards: cardsSchema.optional(),
  // The business they are asking for (Business Mode). Apps that send none ask for the person, as before.
  // Left out for the person's own; there but empty is refused, never taken for that.
  business_id: Joi.string().uuid().lowercase().optional(),
  // The screen the person tapped Ask on (docs/product/ai-assistant-phase1-contract-2026-10-20.md §6).
  // Unknown surfaces are ignored; access is checked as that screen checks it.
  context: Joi.object({
    surface: Joi.string().max(40).required(),
    id: Joi.string().uuid().optional().allow(null),
    home_id: Joi.string().uuid().optional().allow(null),
    // A saved address's Place screen (LOOKUPORDER SPEC 5.3); read only if it is the person's own.
    saved_place_id: Joi.string().uuid().optional().allow(null),
    section: Joi.string().max(40).optional().allow(null),
  }).optional().allow(null),
});

const draftGigSchema = Joi.object({
  text: Joi.string().min(1).max(2000).required(),
  coarseLocation: Joi.object({
    city: Joi.string().max(100),
    state: Joi.string().max(50),
  }).optional(),
  context: Joi.object({
    budgetHint: Joi.string().max(200).optional(),
    timeHint: Joi.string().max(200).optional(),
    category: Joi.string().max(100).optional(),
  }).optional(),
});

const draftListingSchema = Joi.object({
  text: Joi.string().min(1).max(2000).required(),
  coarseLocation: Joi.object({
    city: Joi.string().max(100),
    state: Joi.string().max(50),
  }).optional(),
});

const draftListingVisionSchema = Joi.object({
  images: Joi.array().items(Joi.string()).min(1).max(5).required(),
  text: Joi.string().max(2000).allow('', null),
  latitude: Joi.number().min(-90).max(90).allow(null),
  longitude: Joi.number().min(-180).max(180).allow(null),
});

const draftPostSchema = Joi.object({
  text: Joi.string().min(1).max(2000).required(),
  surface: Joi.string().valid('place', 'connections').optional(),
  coarseLocation: Joi.object({
    city: Joi.string().max(100),
    state: Joi.string().max(50),
  }).optional(),
});

const summarizeMailSchema = Joi.object({
  mailItemId: Joi.string().uuid().required(),
});

const placeBriefSchema = Joi.object({
  placeId: Joi.string().uuid().required(),
});

const propertyProfileSchema = Joi.object({
  homeId: Joi.string().uuid().required(),
});

const pulseSchema = Joi.object({
  homeId: Joi.string().uuid().required(),
});

// ─── Health ─────────────────────────────────────────────────────────────────

router.get('/health', (req, res) => {
  res.json({
    status: 'ok',
    // Protocol support only. Each read checks identity and current access.
    crew_day_reads: 1,
    // Ask inside a business: `business_id` on the chat, the list and the history. A client sends it only to a server that says so.
    business_ask: 1,
    models: {
      chat: CHAT_MODEL,
      draft: DRAFT_MODEL,
    },
  });
});

// ─── Streaming Chat ─────────────────────────────────────────────────────────

router.post('/chat', verifyToken, aiChatLimiter, validate(chatSchema), asyncHandler(async (req, res) => {
  const { message, conversationId, coarseLocation, images, cards, context, business_id: businessId } = req.body;
  const userId = req.user.id;
  // Action cards that create household tasks carry this session's scope, as the
  // tasks screen's own requests do (utils/requestSessionScope.js).
  let sessionScope = null;
  try {
    sessionScope = getRequestSessionScope(req).session_scope;
  } catch {
    sessionScope = null;
  }

  // Set up SSE headers
  res.writeHead(200, {
    'Content-Type': 'text/event-stream',
    // no-transform: a compressing proxy (the web app's Next server, which forwards /api) would
    // otherwise gzip the stream and hold every event until the turn ends.
    'Cache-Control': 'no-cache, no-transform',
    'Connection': 'keep-alive',
    'X-Accel-Buffering': 'no',    // Disable nginx buffering
  });

  // SSE writer helper
  const sseWriter = {
    write(event, data) {
      try {
        res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
      } catch (err) {
        logger.warn('SSE write failed (client probably disconnected)', { event });
      }
    },
    end() {
      try {
        res.write('event: close\ndata: {}\n\n');
        res.end();
      } catch {
        // Client already disconnected
      }
    },
  };

  // Handle client disconnect: stop the model call rather than pay for a reply
  // nobody is reading. (req 'close' also fires when the request body has been
  // read, so the response is the one to watch.)
  const clientGone = new AbortController();
  res.on('close', () => {
    if (!res.writableEnded) clientGone.abort();
  });

  // Which app is asking (X-Client-Platform: "web-<build>", "ios-2.1.5", "android-2.1.5"), so an answer says where
  // things are in that app. Unknown or missing: the assistant isn't told.
  const platform = String(req.get('x-client-platform') || '').trim().toLowerCase();
  const client = ['web', 'ios', 'android'].find((kind) => platform.startsWith(kind)) || null;

  await agentService.streamChat(
    {
      userId, conversationId, message, coarseLocation, images, cards, context, sessionScope, client, businessId: businessId || null,
      user: { id: userId, role: req.user.role || null }, signal: clientGone.signal,
    },
    sseWriter
  );
}));

// ─── Single-turn Draft: Gig ─────────────────────────────────────────────────

router.post('/draft/gig', verifyToken, aiDraftLimiter, draftBudget, validate(draftGigSchema), asyncHandler(async (req, res) => {
  const { text, coarseLocation, context } = req.body;
  const result = await agentService.draftGig({
    text,
    coarseLocation,
    context,
    userId: req.user.id,
  });

  if (result.error) {
    return res.status(aiErrorStatus(result.error)).json(result);
  }

  res.json(result);
}));

// ─── Single-turn Draft: Listing ─────────────────────────────────────────────

/**
 * Behind `deal_items`: the list of facts for what the draft describes, with the answers its words suggest (docs/product/deal-agent/
 * 07-items-contract.md, section 3). They are for the seller to check: nothing is a fact until they confirm it.
 */
async function withItem(user, result, from) {
  if (!result.draft?.category || !(await itemsOn(user))) return result;
  const text = [result.draft.title, result.draft.description].filter(Boolean).join('\n');
  return { ...result, item: itemFacts.catalogue({ category: result.draft.category, text, from }) };
}

router.post('/draft/listing', verifyToken, aiDraftLimiter, draftBudget, validate(draftListingSchema), asyncHandler(async (req, res) => {
  const { text, coarseLocation } = req.body;
  const result = await agentService.draftListing({
    text,
    coarseLocation,
    userId: req.user.id,
  });

  if (result.error) {
    return res.status(aiErrorStatus(result.error)).json(result);
  }

  res.json(await withItem(req.user, result, 'words'));
}));

// ─── Single-turn Draft: Listing Vision (Snap & Sell) ────────────────────────

router.post('/draft/listing-vision', verifyToken, aiDraftLimiter, draftBudget, validate(draftListingVisionSchema), asyncHandler(async (req, res) => {
  const { images, text, latitude, longitude } = req.body;
  const result = await agentService.draftListingFromImages({
    images,
    text,
    latitude,
    longitude,
    userId: req.user.id,
  });

  if (result.error) {
    return res.status(aiErrorStatus(result.error)).json(result);
  }

  res.json(await withItem(req.user, result, 'photos'));
}));

// ─── Single-turn Draft: Post ────────────────────────────────────────────────

router.post('/draft/post', verifyToken, aiDraftLimiter, draftBudget, validate(draftPostSchema), asyncHandler(async (req, res) => {
  const { text, surface, coarseLocation } = req.body;
  const result = await agentService.draftPost({
    text,
    surface,
    coarseLocation,
    userId: req.user.id,
  });

  if (result.error) {
    return res.status(aiErrorStatus(result.error)).json(result);
  }

  res.json(result);
}));

// ─── Post Suggestion (the composer's AI assist) ─────────────────────────────
// Fills the composer's fields from the person's photos (`photos`, up to 4), the place
// they picked and what they've written so far; the composer's own Post publishes. The
// photos are read in memory and never stored.

const receivePostPhotos = multer({
  storage: multer.memoryStorage(),
  limits: {
    fieldNameSize: 100, fieldSize: 24 * 1024, fields: 16, parts: 24,
    files: postSuggestion.MAX_PHOTOS, fileSize: postSuggestion.MAX_PHOTO_BYTES,
  },
}).array('photos', postSuggestion.MAX_PHOTOS);

function postPhotosUpload(req, res, next) {
  receivePostPhotos(req, res, (err) => {
    if (!err) return next();
    if (err.code === 'LIMIT_FILE_SIZE') {
      return res.status(413).json({ error: 'FILE_TOO_LARGE', message: 'One of those photos is over 10 MB. Try a smaller one.' });
    }
    if (err.code === 'LIMIT_FILE_COUNT' || err.code === 'LIMIT_UNEXPECTED_FILE') {
      return res.status(400).json({ error: 'TOO_MANY_PHOTOS', message: `Choose up to ${postSuggestion.MAX_PHOTOS} photos.` });
    }
    return res.status(400).json({ error: 'FILE_UNREADABLE', message: "Couldn't read those photos. Please try again." });
  });
}

const draftPostSuggestionSchema = Joi.object({
  // `moment` (a Moment's caption) only from the Studio.
  postType: Joi.string().valid(...postSuggestion.POST_TYPES, ...postSuggestion.STUDIO_TYPES).required(),
  // Sent by the new Pulse's Studio only (behind `pulse_reinvented`): the person's own Pantopus AI choice is honoured,
  // and the post has no title. Today's composer never sends it, so its requests are answered as before.
  studio: Joi.boolean().optional(),
  audience: Joi.string().valid('nearby', 'connections').optional(),
  // What the person has filled in so far.
  title: Joi.string().max(255).allow('').optional(),
  body: Joi.string().max(5000).allow('').optional(),
  businessName: Joi.string().max(255).allow('').optional(),
  eventVenue: Joi.string().max(255).allow('').optional(),
  lastSeenLocation: Joi.string().max(255).allow('').optional(),
  // The place they tagged (its name and address), or the area they're posting to ("Camas, WA").
  place: Joi.string().max(255).allow('').optional(),
  placeAddress: Joi.string().max(500).allow('').optional(),
});

router.post('/draft/post-suggestion', verifyToken, aiDraftLimiter, draftBudget, postPhotosUpload, validate(draftPostSuggestionSchema), asyncHandler(async (req, res) => {
  const studio = req.body.studio === true;
  if (!studio && postSuggestion.STUDIO_TYPES.includes(req.body.postType)) {
    return res.status(400).json({ error: 'Validation failed', message: 'A Moment is written only from the Studio.' });
  }
  // The Studio is the new Pulse's (`pulse_reinvented`, decided by the server): a person whose switch is off gets the
  // build's own answer, and the apps read the switch again. Then the person's own Pantopus AI switch (CONTRACT 7d): off,
  // nothing goes to the model.
  if (studio) {
    if (!(await momentStore.reinventedOn(req.user))) {
      const off = momentStore.REINVENTED_OFF;
      return res.status(off.status).json({ error: off.message, code: off.code, message: off.message });
    }
    let on;
    try {
      on = await aiSetting.aiOnOrThrow(req.user.id);
    } catch (err) {
      return res.status(err.status || 503).json({ error: err.code || 'PANTOPUS_AI_UNAVAILABLE', code: err.code, message: err.message });
    }
    if (!on) return res.status(403).json({ error: aiSetting.OFF.code, code: aiSetting.OFF.code, message: aiSetting.OFF.message });
  }
  const files = req.files || [];
  if (!files.length && !postSuggestion.hasWords(req.body)) {
    return res.status(400).json({ error: 'NOTHING_TO_GO_ON', message: 'Add a photo or a few words first.' });
  }
  const result = await agentService.suggestPost({ files, fields: req.body, userId: req.user.id });
  if (result.error) {
    return res.status(aiErrorStatus(result.error)).json(result);
  }
  res.json(result);
}));

// ─── Pickup Days from a Flyer ───────────────────────────────────────────────
// Fills the pickup editor; the editor's own Save writes the days.

const draftPickupScheduleSchema = Joi.object({
  // The person's own uploads (POST /api/upload/ai-media).
  images: Joi.array().items(Joi.string().uri()).min(1).max(3),
  text: Joi.string().max(1000),
}).or('images', 'text');

router.post('/draft/pickup-schedule', verifyToken, aiDraftLimiter, draftBudget, validate(draftPickupScheduleSchema), asyncHandler(async (req, res) => {
  const { images, text } = req.body;
  const result = await agentService.readPickupSchedule({ images, text, userId: req.user.id });
  if (result.error) {
    return res.status(aiErrorStatus(result.error)).json(result);
  }
  res.json(result);
}));

// ─── Radon Result from a Lab Report ─────────────────────────────────────────
// Fills the Today radon sheet; the sheet's own Save records the answer. The
// report (one photo or PDF, as `file`) is read in memory and never stored.

const receiveRadonReport = multer({
  storage: multer.memoryStorage(),
  limits: { fieldNameSize: 100, fieldNestingDepth: 3, fieldArrayIndexLimit: 32, fileSize: radonReport.MAX_REPORT_BYTES, files: 1, fields: 8, parts: 9, fieldSize: 4096 },
}).single('file');

function radonReportUpload(req, res, next) {
  receiveRadonReport(req, res, (err) => {
    if (!err) return next();
    if (err.code === 'LIMIT_FILE_SIZE') {
      return res.status(413).json({ error: 'FILE_TOO_LARGE', message: 'That file is over 10 MB. Try a photo of the report instead.' });
    }
    return res.status(400).json({ error: 'FILE_UNREADABLE', message: "Couldn't read that file. Try a photo or a PDF of the report." });
  });
}

router.post('/draft/radon-result', verifyToken, aiDraftLimiter, draftBudget, radonReportUpload, asyncHandler(async (req, res) => {
  if (!req.file) {
    return res.status(400).json({ error: 'NO_FILE', message: 'Choose a photo or a PDF of your radon report.' });
  }
  const result = await agentService.readRadonReport({ file: req.file.buffer, userId: req.user.id });
  if (result.error) {
    return res.status(aiErrorStatus(result.error)).json(result);
  }
  res.json(result);
}));

// ─── Mail Opening Suggestion ────────────────────────────────────────────────

const draftMailOpeningSchema = Joi.object({
  intent: Joi.string().valid(
    'personal_note', 'household_notice', 'bill_request',
    'offer_promotion', 'document', 'package_pickup', 'certified_signature'
  ).required(),
  ink: Joi.string().valid('ivory', 'slate', 'forest', 'rose', 'midnight').required(),
  recipientName: Joi.string().min(1).max(200).required(),
  body: Joi.string().max(2000).optional().allow(''),
});

router.post('/draft/mail-opening', verifyToken, aiDraftLimiter, draftBudget, validate(draftMailOpeningSchema), asyncHandler(async (req, res) => {
  const { intent, ink, recipientName, body } = req.body;
  const result = await agentService.draftMailOpening({
    intent,
    ink,
    recipientName,
    body: body || undefined,
    userId: req.user.id,
  });

  // Per spec: AI failures return 200 with suggestion: null
  // so the frontend treats it as "no suggestion available" gracefully
  if (result.error) {
    return res.json({ suggestion: null, error: result.error });
  }

  res.json({ suggestion: result.suggestion });
}));

// ─── Christmas Card Note ("Help me write it") ───────────────────────────────
// Three short notes for the back of a Christmas card (launch key card_note_help, which needs mailbox and
// holiday_cards on too; GET /api/mailbox/cards says `note_help` while it can be used). The sender picks one and
// edits it on the card; nothing here stores or sends anything.

const cardNoteHelpOn = () => areLaunchFeaturesEnabled(['mailbox', 'holiday_cards', 'card_note_help']);

const draftCardNoteSchema = Joi.object({
  // The picture they picked (a design id from GET /api/mailbox/cards).
  design: Joi.string().max(64).required(),
  // The first names the card is to, as the app shows them (none for an address or a link), and how many people it
  // goes to in all: a list gets one note, so past one person no one is named.
  to: Joi.array().items(Joi.string().trim().min(1).max(cardNote.NAME_LIMIT)).max(20).default([]),
  count: Joi.number().integer().min(0).max(20).optional(),
  // "Anything to mention?"
  hint: Joi.string().trim().max(cardNote.HINT_LIMIT).allow('').optional(),
  // What's on the card so far.
  note: Joi.string().max(4000).allow('').optional(),
  // The notes they've already been shown ("Try again"), so the next three differ.
  passed_over: Joi.array().items(Joi.string().max(1200)).max(cardNote.PASSED_OVER_MAX).optional(),
});

router.post('/draft/card-note', verifyToken, (req, res, next) => {
  if (!cardNoteHelpOn()) return res.status(404).json({ error: 'Not found' });
  return next();
}, aiDraftLimiter, draftBudget, validate(draftCardNoteSchema), asyncHandler(async (req, res) => {
  const { to, count, hint, note, passed_over: passedOver } = req.body;
  // A photo card too, while the card round is on (holidayCards.PHOTO_CARD: it is never in the catalog).
  // The year-round photo card only while CARD_EVERYDAY is on as well; off, it is no design.
  const design = cardImprovementsOn() && (!holidayCards.isEverydayPhotoDesign(req.body.design) || cardEverydayOn())
    ? holidayCards.designOf(req.body.design) : holidayCards.designById(req.body.design);
  if (!design) return res.status(400).json({ error: 'CARD_DESIGN_UNKNOWN', message: 'Pick a card first.' });
  const result = await agentService.suggestCardNote({
    design,
    to,
    count,
    hint,
    // No more than fits on the card.
    note: note ? [...note].slice(0, holidayCards.MESSAGE_LIMIT).join('') : undefined,
    passedOver,
    userId: req.user.id,
  });
  if (result.error) return res.status(aiErrorStatus(result.error)).json(result);
  return res.json({ notes: result.notes });
}));

// ─── Mail Summarization ─────────────────────────────────────────────────────

router.post('/summarize/mail', verifyToken, aiDraftLimiter, draftBudget, validate(summarizeMailSchema), asyncHandler(async (req, res) => {
  const { mailItemId } = req.body;
  // A piece's summary is made once and kept (Mail tab, SRV-2): a second ask answers the kept one, with no AI call.
  const kept = await getAuthorizedMail({ mailItemId, userId: req.user.id, select: 'mail_extracted' });
  if (kept?.mail_extracted?.ai_summary?.summary) return res.json(kept.mail_extracted.ai_summary);
  const result = await agentService.summarizeMail({
    mailItemId,
    userId: req.user.id,
  });

  if (result.error) {
    const status = result.error === 'MAIL_NOT_FOUND' ? 404
      : aiErrorStatus(result.error);
    return res.status(status).json(result);
  }

  await storeSummary(mailItemId, result);
  res.json(result);
}));

// ─── Place Brief ────────────────────────────────────────────────────────────

router.get('/place-brief', verifyToken, aiDraftLimiter, draftBudget, asyncHandler(async (req, res) => {
  const { error: validError } = placeBriefSchema.validate(req.query);
  if (validError) {
    return res.status(400).json({ error: 'Validation failed', message: validError.message });
  }

  const result = await agentService.generatePlaceBrief({
    placeId: req.query.placeId,
    userId: req.user.id,
  });

  if (result.error) {
    const status = result.error === 'PLACE_NOT_FOUND' ? 404
      : aiErrorStatus(result.error);
    return res.status(status).json(result);
  }

  res.json(result);
}));

// ─── Property Profile ────────────────────────────────────────────────────────

router.get('/property-profile', verifyToken, asyncHandler(async (req, res) => {
  const { error: validError } = propertyProfileSchema.validate(req.query);
  if (validError) {
    return res.status(400).json({ error: 'Validation failed', message: validError.message });
  }

  const homeId = req.query.homeId;
  const userId = req.user.id;

  const access = await checkHomePermission(homeId, userId, 'home.view');
  if (!access.hasAccess) {
    return res.status(403).json({ error: 'You do not have access to this home' });
  }

  const result = await propertyIntelligenceService.getProfile(homeId);

  if (!result.profile) {
    return res.status(404).json({ error: 'Home not found' });
  }

  res.json(access.isOwner ? result : { ...result, profile: propertyIntelligenceService.factsOnly(result.profile) });
}));

// ─── Neighborhood Pulse ──────────────────────────────────────────────────────

router.get('/pulse', verifyToken, asyncHandler(async (req, res) => {
  const { error: validError } = pulseSchema.validate(req.query);
  if (validError) {
    return res.status(400).json({ error: 'Validation failed', message: validError.message });
  }

  const homeId = req.query.homeId;
  const userId = req.user.id;

  const access = await checkHomePermission(homeId, userId, 'home.view');
  if (!access.hasAccess) {
    return res.status(403).json({ error: 'You do not have access to this home' });
  }

  const result = await neighborhoodPulseComposer.compose({ homeId, userId, viewerIsOwner: Boolean(access.isOwner) });

  if (result.error) {
    const status = result.error === 'HOME_NOT_FOUND' ? 404 : 500;
    return res.status(status).json(result);
  }

  res.json(result);
}));

// ─── Conversation Management ────────────────────────────────────────────────

/**
 * `?business_id=`: null when the request names no business, undefined once a bad one was answered. Empty, given twice, not an
 * id or spelled another way (`business_id[]`) is a bad one: what was meant for a business never turns into the person's own.
 */
function askedBusiness(req, res) {
  const named = Object.keys(req.query).filter((key) => /^business/i.test(key));
  if (!named.length) return null;
  const { value, error } = Joi.string().uuid().lowercase().required().validate(req.query.business_id);
  if (!error && named.length === 1) return value;
  res.status(400).json({ error: 'Invalid business' });
  return undefined;
}
/** The words of a business conversation that is closed, or belongs somewhere else. */
const askRoute = (handler) => asyncHandler(async (req, res) => {
  try {
    await handler(req, res);
  } catch (err) {
    if (!(err instanceof BusinessAskError)) throw err;
    res.status(err.status).json({ error: err.message, code: err.code });
  }
});

router.get('/conversations', verifyToken, askRoute(async (req, res) => {
  const { value: order, error } = Joi.string().valid('newest', 'oldest').default('newest').validate(req.query.order);
  if (error) return res.status(400).json({ error: 'Invalid conversation order' });
  const business = askedBusiness(req, res);
  if (business === undefined) return;
  if (business) {
    res.set('Cache-Control', 'private, no-store');
    return res.json(await agentService.listBusinessConversations(req.user.id, business, { oldestFirst: order === 'oldest' }));
  }
  // The apps read this as the assistant opens: their home's context is read now, so their first message finds it ready.
  agentService.readChatContextAhead(req.user.id);
  const conversations = await agentService.listConversations(req.user.id, { oldestFirst: order === 'oldest' });
  res.json({ conversations });
}));

// A conversation's history, so an app can show it again after a relaunch. `?cards=` is the
// chat request's list, comma-separated: an app gets back only the cards it can show, so a
// build without action cards never sees one that another build of the same account made.
router.get('/conversations/:id/messages', verifyToken, askRoute(async (req, res) => {
  const { error: invalid } = Joi.string().uuid().validate(req.params.id);
  if (invalid) return res.status(404).json({ error: 'Conversation not found' });
  const { value: cards, error: badCards } = cardsQuery(req.query.cards);
  if (badCards) return res.status(400).json({ error: 'Validation failed', message: badCards.message });
  const businessId = askedBusiness(req, res);
  if (businessId === undefined) return;
  if (businessId) res.set('Cache-Control', 'private, no-store');
  else agentService.readChatContextAhead(req.user.id);
  const conversation = await agentService.getConversationMessages(req.user.id, req.params.id, { cards, businessId, user: { id: req.user.id, role: req.user.role || null } });
  if (!conversation) return res.status(404).json({ error: 'Conversation not found' });
  res.json(conversation);
}));

// Only inside a business: no app deletes all of a person's own at once, and a request that lost its id on the way
// (`/conversations/`) arrives here too.
router.delete('/conversations', verifyToken, asyncHandler(async (req, res) => {
  const business = askedBusiness(req, res);
  if (business === undefined) return;
  if (!business) return res.status(400).json({ error: 'Invalid business' });
  if (!(await agentService.deleteBusinessConversations(req.user.id, business))) return res.status(500).json({ error: 'The conversations weren’t deleted. Please try again.' });
  res.json({ message: 'Conversations deleted' });
}));

router.delete('/conversations/:id', verifyToken, asyncHandler(async (req, res) => {
  const { id } = req.params;
  if (Joi.string().uuid().validate(id).error) return res.status(404).json({ error: 'Conversation not found' });
  if (!(await agentService.deleteConversation(req.user.id, id))) return res.status(500).json({ error: 'The conversation wasn’t deleted. Please try again.' });
  res.json({ message: 'Conversation deleted' });
}));

// ─── "Fewer like this" ──────────────────────────────────────────────────────
// The secondary action on every nudge's card (phase 2 contract §3.6): mutes that kind
// of suggestion for 30 days; on the morning brief, the plain briefing comes back.

router.post('/nudges/:notificationId/fewer', verifyToken, asyncHandler(async (req, res) => {
  const result = await nudgeEngine.fewerLikeThis(req.user.id, req.params.notificationId);
  if (!result) return res.status(404).json({ error: 'Suggestion not found' });
  res.json(result);
}));

// ─── Card done states ───────────────────────────────────────────────────────
// Phase 3 contract §4.2: the apps report what ran on a card, so every device (and a
// reinstall) shows it done. The writes limiter verifyToken applies covers it.

const cardStateSchema = Joi.object({
  status: Joi.string().valid('done', 'dismissed').required(),
  action_id: Joi.when('status', {
    is: 'done',
    then: Joi.string().max(40).required(),
    otherwise: Joi.string().max(40).allow(null).optional(),
  }),
  item_id: Joi.string().max(100).allow(null).optional(),
  link: Joi.string().max(500).allow(null, '').optional(),
});

router.post('/cards/:cardId/state', verifyToken, validate(cardStateSchema), asyncHandler(async (req, res) => {
  const result = await cardState.reportState(req.user.id, req.params.cardId, req.body);
  if (result.code) return res.status(result.status).json({ error: result.message, code: result.code });
  res.json(result);
}));

// ─── What Pantopus remembers ────────────────────────────────────────────────
// Phase 3 contract §5.4: the person's own items only. An item is added only from a
// memory_save card they tapped (POST with the card's id), as the card showed it.

function memoryRoute(handler) {
  return asyncHandler(async (req, res) => {
    try {
      await handler(req, res);
    } catch (err) {
      if (err instanceof memory.MemoryError) return res.status(err.status).json({ error: err.message, code: err.code });
      throw err;
    }
  });
}

// ─── The notice before the first use: who runs Pantopus AI, asked once per account on the phones ───
const noticeRoute = (run) => asyncHandler(async (req, res) => {
  res.set('Cache-Control', 'private, no-store');
  try {
    res.json(await run(req.user.id, req.body));
  } catch (err) {
    logger.error('AI notice error', { error: err.message, userId: req.user.id });
    res.status(503).json({ error: "Couldn't check this right now. Please try again." });
  }
});

/** GET /api/ai/notice — { agreed, on }: whether this person pressed Continue, on any phone, and their Pantopus AI switch. */
const noticeOf = async (userId) => {
  const [agreed, on] = await Promise.all([aiSetting.noticeAgreed(userId), aiSetting.aiOnOrThrow(userId)]);
  return { agreed, on };
};
router.get('/notice', verifyToken, noticeRoute(noticeOf));

/** POST /api/ai/notice/first — their app asks before the first use, so until they press Continue nothing starts by itself. */
router.post('/notice/first', verifyToken, noticeRoute(async (userId) => {
  await aiSetting.noticeComesFirst(userId);
  return noticeOf(userId);
}));

/** POST /api/ai/notice — they did, `waited_ms` ago when the phone couldn't send it at once. "Not now" is never sent. */
router.post('/notice', verifyToken, noticeRoute(async (userId, body) => {
  await aiSetting.agreeToNotice(userId, Number(body?.waited_ms) || 0);
  return noticeOf(userId);
}));

/** DELETE /api/ai/notice — Pantopus AI turned off in Settings: the next use asks again. */
router.delete('/notice', verifyToken, noticeRoute(async (userId) => {
  await aiSetting.takeBackNotice(userId);
  return noticeOf(userId);
}));

router.get('/memory', verifyToken, memoryRoute(async (req, res) => {
  res.json(await memory.listMemory(req.user.id, { opens: String(req.query.opens || '').split(',') }));
}));

router.post('/memory', verifyToken, validate(Joi.object({ card_id: Joi.string().uuid().required() })), memoryRoute(async (req, res) => {
  const { status, item } = await memory.saveFromCard(req.user.id, req.body.card_id);
  res.status(status).json({ item, ...(item.kind === 'plan_alert' ? await pauses.pausedNote(req.user) : {}) });
}));

router.post('/memory/reviewed', verifyToken, memoryRoute(async (req, res) => {
  res.json(await memory.markReviewed(req.user.id));
}));

router.patch('/memory/:id', verifyToken, validate(Joi.object({ fact: Joi.string().max(1000).required() })), memoryRoute(async (req, res) => {
  res.json({ item: await memory.editFact(req.user.id, req.params.id, req.body.fact) });
}));

router.delete('/memory/:id', verifyToken, memoryRoute(async (req, res) => {
  const { touched } = await memory.forget(req.user.id, req.params.id);
  // Installed apps know the empty answer; one that asks is told which searches this changed.
  if (req.query.touched === 'true') return res.json({ touched });
  return res.status(204).end();
}));

router.delete('/memory', verifyToken, memoryRoute(async (req, res) => {
  const { deleted, touched } = await memory.forgetAll(req.user.id);
  // As with one: installed apps know the answer without it.
  res.json(req.query.touched === 'true' ? { deleted, touched } : { deleted });
}));

// ─── Needs you ──────────────────────────────────────────────────────────────
// Phase 3 contract §6.2: read as the person from the screens' own services, each source
// within 1.5 seconds (`partial` when one was left out). No model call, nothing written.

//
// `?view=today` is the simpler Today's (docs/product/autopilot-v2/10-first-part-contract.md, section 3), for people with the
// switch `taken_care_of`. Without `view`, or with the switch off, the answer is the one installed apps know.

router.get('/needs-you', verifyToken, asyncHandler(async (req, res) => {
  if (req.query.view === 'today' && await isFeatureEnabled(pauses.SWITCH, req.user)) {
    return res.json(await needsYouToday({
      user: req.user, homeId: req.query.home_id, opens: req.query.opens, kept: typeof req.query.kept === 'string' ? req.query.kept.slice(0, 200) : null, deviceZone: req.query.device_time_zone,
    }));
  }
  res.json(await needsYou({ userId: req.user.id, user: { id: req.user.id, role: req.user.role || null } }));
}));

// ─── Taken care of ──────────────────────────────────────────────────────────
// What Pantopus does for the person on its own, what it did, what is off, and Pause all
// (docs/product/autopilot-v2/10-first-part-contract.md, sections 4 to 6). Only for people with the switch.

function takenCareRoute(handler) {
  return asyncHandler(async (req, res) => {
    if (!(await isFeatureEnabled(pauses.SWITCH, req.user))) return res.status(404).json({ error: 'Not found', code: 'TAKEN_CARE_OF_OFF' });
    res.set('Cache-Control', 'private, no-store');
    try {
      return res.json(await handler(req, { deviceZone: req.query.device_time_zone }));
    } catch (err) {
      if (err instanceof takingCare.CursorError) return res.status(400).json({ error: err.message, code: 'INVALID_CURSOR' });
      logger.warn('taken_care_of.failed', { userId: req.user.id, path: req.path, error: err.message });
      return res.status(503).json({ error: "We couldn't load this right now. Please try again.", code: 'TAKEN_CARE_OF_UNAVAILABLE' });
    }
  });
}

router.get('/taken-care-of', verifyToken, takenCareRoute((req, opts) => takingCare.page(req.user, opts)));

router.get('/taken-care-of/earlier', verifyToken, takenCareRoute((req, opts) => takingCare.earlier(req.user, {
  ...opts, before: req.query.before, limit: req.query.limit,
})));

router.get('/taken-care-of/pause-preview', verifyToken, takenCareRoute((req, opts) => takingCare.pausePreview(req.user, opts)));

router.post('/taken-care-of/pause', verifyToken, takenCareRoute(async (req, opts) => {
  await pauses.pause(req.user.id);
  return takingCare.page(req.user, opts);
}));

router.post('/taken-care-of/resume', verifyToken, takenCareRoute(async (req, opts) => {
  await pauses.resume(req.user.id);
  return takingCare.page(req.user, opts);
}));

// ─── Follow-ups ─────────────────────────────────────────────────────────────
// Phase 3 contract §7.1: set only from a follow_up card the person tapped, as it was shown.

function followUpRoute(handler) {
  return asyncHandler(async (req, res) => {
    try {
      await handler(req, res);
    } catch (err) {
      if (err instanceof followUps.FollowUpError) return res.status(err.status).json({ error: err.message, code: err.code });
      throw err;
    }
  });
}

router.get('/follow-ups', verifyToken, followUpRoute(async (req, res) => {
  res.json({ follow_ups: await followUps.listWaiting(req.user.id) });
}));

router.post('/follow-ups', verifyToken, validate(Joi.object({ card_id: Joi.string().uuid().required() })), followUpRoute(async (req, res) => {
  const { status, follow_up: followUp } = await followUps.setFromCard(req.user.id, req.body.card_id);
  res.status(status).json({ follow_up: followUp, ...(await pauses.pausedNote(req.user)) });
}));

router.delete('/follow-ups/:id', verifyToken, followUpRoute(async (req, res) => {
  res.json(await followUps.cancel(req.user.id, req.params.id));
}));

// ─── Glance answers ─────────────────────────────────────────────────────────
// Phase 3 contract §8.2: written from facts as the person (no model call, nothing written).
// A home_id must be theirs: chosenHome would quietly fall back to the default home.

router.get('/glance/:topic', verifyToken, aiDraftLimiter, asyncHandler(async (req, res) => {
  const homeId = req.query.home_id ?? null;
  try {
    res.json(await glance(req.user.id, req.params.topic, { homeId }));
  } catch (err) {
    if (err instanceof GlanceError) return res.status(404).json({ code: err.code, speech: err.speech, link: err.link });
    throw err;
  }
}));

// ─── Standing rules ─────────────────────────────────────────────────────────
// Phase 3 contract §18.5: the person's own rules only. A rule is turned on only from a
// rule_save card they tapped (POST with the card's id), as the card showed it.

function ruleRoute(handler) {
  return asyncHandler(async (req, res) => {
    try {
      await handler(req, res);
    } catch (err) {
      if (err instanceof rules.RuleError || err instanceof shopCards.ShopCardError) return res.status(err.status).json({ error: err.message, code: err.code });
      if (err instanceof DealError) return res.status(err.status).json({ error: err.message, code: err.code, ...err.more });
      throw err;
    }
  });
}

router.get('/rules', verifyToken, ruleRoute(async (req, res) => {
  res.json(await rules.listRules(req.user.id));
}));

router.post('/rules', verifyToken, validate(Joi.object({ card_id: Joi.string().uuid().required() })), ruleRoute(async (req, res) => {
  const dealCard = await deals.cardOf(req.user.id, req.body.card_id);
  if (dealCard) {
    const { status, rule } = await deals.confirm(req.user, dealCard);
    return res.status(status).json({ rule });
  }
  // A shop watch, or somebody at home who reminds of a pickup, as their card showed it (services/ai/shopTools.js).
  const shopCard = await shopCards.confirm(req.user, req.body.card_id);
  if (shopCard) return res.status(shopCard.status).json({ ...shopCard.body, ...(await pauses.pausedNote(req.user)) });
  const { status, rule } = await rules.saveFromCard(req.user.id, req.body.card_id);
  res.status(status).json({ rule, ...(await pauses.pausedNote(req.user)) });
}));

const ruleChangeSchema = Joi.object({ enabled: Joi.boolean(), extend: Joi.boolean().valid(true) }).or('enabled', 'extend');

router.patch('/rules/:id', verifyToken, validate(ruleChangeSchema), ruleRoute(async (req, res) => {
  const deal = await deals.findAny(req.user.id, req.params.id);
  if (deal) return res.json(await deals.change(deal, req.body));
  const changed = await rules.changeRule({ id: req.user.id, role: req.user.role || null }, req.params.id, req.body);
  res.json({ ...changed, ...(req.body.enabled !== false && changed.rule.enabled ? await pauses.pausedNote(req.user) : {}) });
}));

router.delete('/rules/:id', verifyToken, ruleRoute(async (req, res) => {
  const deal = await deals.findAny(req.user.id, req.params.id);
  if (deal) {
    await deals.remove(deal);
    return res.status(204).end();
  }
  await rules.deleteRule(req.user.id, req.params.id);
  res.status(204).end();
}));

// ─── Deals ──────────────────────────────────────────────────────────────────
// "Let Pantopus handle it" and "Find work for me" (docs/product/deal-agent/02-pilot-contract.md, sections 8 to 10). A preview gives no
// permission; the person turns it on through POST /rules with the card it stored. Stopping works with the switch off, too.

const dealPreviewSchema = Joi.object({
  role: Joi.string().valid('poster', 'helper', 'buyer', 'seller').required(),
  // A posted task, or the one in the composer: then nothing is stored and nothing can be turned on.
  subject: Joi.alternatives().try(
    Joi.object({ type: Joi.string().valid('gig').required(), id: Joi.string().uuid().required() }),
    Joi.object({
      // Its kind is often not known yet: the words are still being typed. Then the answer says what it can't say (previewDraft).
      type: Joi.string().valid('draft').required(), title: Joi.string().max(255).allow('', null), category: Joi.string().max(100).allow('', null),
      requirements: Joi.array().max(6).items(Joi.object({ key: Joi.string().max(40).required(), by: Joi.string().valid('helper', 'poster').default('helper') })).allow(null),
      estimated_duration: Joi.number().positive().max(240).allow(null), schedule_type: Joi.string().valid('asap', 'today', 'scheduled', 'flexible').allow(null),
      scheduled_start: Joi.date().iso().allow(null), time_window_start: Joi.date().iso().allow(null), time_window_end: Joi.date().iso().allow(null), deadline: Joi.date().iso().allow(null),
      engagement_mode: Joi.string().valid('instant_accept', 'curated_offers', 'quotes').allow(null), pay_type: Joi.string().valid('fixed', 'hourly', 'offers').allow(null), price: Joi.number().min(0).max(999999.99).allow(null),
      location: Joi.object({ latitude: Joi.number().min(-90).max(90).required(), longitude: Joi.number().min(-180).max(180).required() }).allow(null),
    }),
    // Something for sale, for its seller (07-items-contract.md, section 8).
    Joi.object({ type: Joi.string().valid('listing').required(), id: Joi.string().uuid().required() }),
    // Something only people it fits can see (08-private-matches-contract.md, section 8).
    Joi.object({ type: Joi.string().valid('private').required(), id: Joi.string().uuid().required() }),
    // The one on the form, before it is posted: nothing is stored and nothing can be turned on.
    Joi.object({
      type: Joi.string().valid('listing_draft').required(), audience: Joi.string().valid('public', 'private'), title: Joi.string().max(255).allow('', null), category: Joi.string().max(100).allow('', null), kind: Joi.string().max(40).allow(null), price: Joi.number().min(0).max(999999.99).allow(null),
      handoff: Joi.object().unknown(true).allow(null), location: Joi.object({ latitude: Joi.number().min(-90).max(90).required(), longitude: Joi.number().min(-180).max(180).required() }).allow(null),
    }),
  ).allow(null).when('role', { is: Joi.valid('poster', 'seller'), then: Joi.when('/repeat', { is: Joi.object().required(), then: Joi.valid(null), otherwise: Joi.required().invalid(null) }), otherwise: Joi.valid(null) })
    // A task for its poster, an item for its seller: never the one for the other.
    .custom((value, helpers) => { const { role } = helpers.state.ancestors[0]; return !value || (value.type.startsWith('listing') || value.type === 'private') === (role === 'seller') ? value : helpers.error('any.invalid'); }),
  terms: Joi.object().unknown(true).default({}),
  // "Repeat this" (10-learning-contract.md, section 8): its clock and caps, checked where they are read.
  repeat: Joi.object().unknown(true).allow(null),
  // Which terms a request in words filled in ("You said so"): their names, never what was said.
  said: Joi.array().max(20).items(Joi.string().max(40)),
  // A buyer's search: "Just mine" or "Our home's" (11-household-search-contract.md, section 3). Not said, it stays as it is, and a new one is theirs alone.
  share_home: Joi.boolean(),
  device_time_zone: Joi.string().max(60).allow(null),
  rule_id: Joi.string().uuid().allow(null),
  revision: Joi.number().integer().min(1).allow(null),
});

// What somebody looks for, their limit and where their task is stay out of a refusal, and out of the log.
router.post('/deals/preview', verifyToken, validate(dealPreviewSchema, { hide: ['subject', 'terms', 'repeat'] }), dealsRoute(async (req, res) => {
  res.json(await deals.preview(req.user, req.body));
}));

// A private look back at a week or a month (services/deals/recap.js), by the clock where this person lives.
router.get('/deals/recap', verifyToken, dealsRoute(async (req, res) => {
  const zone = await require('../services/ai/chatContext').userTimeZone(req.user.id);
  res.json(await require('../services/deals/recap').recapFor(req.user, { period: req.query.period, of: typeof req.query.of === 'string' ? req.query.of : null }, require('luxon').DateTime.now().setZone(zone || 'America/Los_Angeles')));
}));

// "Adjust preferences" on a card of the assistant's: the sheet, with what the card had.
router.get('/deals/cards/:id', verifyToken, dealsRoute(async (req, res) => {
  res.json(await deals.behindCard(req.user, req.params.id));
}));

router.get('/deals/:id', verifyToken, dealsRoute(async (req, res) => {
  // `private=1`: this app draws private matches (08-private-matches-contract.md, section 3).
  res.json(await deals.page(req.user, req.params.id, new Date(), { all: req.query.private === '1' }));
}));

// A search shared with the people one lives with (docs/product/deal-agent/11-household-search-contract.md).
router.put('/deals/:id/home', verifyToken, validate(Joi.object({ shared: Joi.boolean().required() })), dealsRoute(async (req, res) => {
  res.json(await household().setShared(req.user, req.params.id, req.body.shared));
}));
router.post('/home-searches/:id/join', verifyToken, homeRoute(async (req, res) => {
  res.json(await household().join(req.user, req.params.id));
}));
router.get('/home-searches/:id', verifyToken, homeRoute(async (req, res) => {
  res.json(await household().page(req.user, req.params.id));
}));
router.delete('/home-searches/:id', verifyToken, homeRoute(async (req, res) => {
  await household().leave(req.user, req.params.id);
  res.status(204).end();
}));

// "Reserve one match for me", and one automatic hold (docs/product/deal-agent/13-spending-rules.md, section 5). Only for the people of its switch.
// A poster's, for booking a helper (21-hiring-hold-contract.md), has the same addresses and words of its own. Without its switch there is no trace of it; what was given can be taken back all the same.
const taskPermission = () => require('../services/deals/spend/taskPermission');
const holdPermission = async (req, opts) => ((await taskPermission().isTask(req.user, req.params.id, opts)) ? taskPermission() : require('../services/deals/spend/permission'));
const { giveSchema: holdPermissionSchema, hoursSchema: holdHoursSchema } = require('../services/deals/spend/permission');
router.get('/deals/:id/hold-permission', verifyToken, dealsRoute(async (req, res) => {
  res.json(await (await holdPermission(req)).sheet(req.user, req.params.id));
}));
router.post('/deals/:id/hold-permission/preview', verifyToken, validate(holdPermissionSchema), dealsRoute(async (req, res) => {
  res.json(await (await holdPermission(req)).preview(req.user, req.params.id, req.body));
}));
// The switch before the proof: nobody is asked who they are for something that isn't there, and no proof is used up for it.
const holdSwitch = (req, res, next) => Promise.all([require('../services/deals/switches').autoHoldOn(req.user), taskPermission().isTask(req.user, req.params.id)]).then((ways) => ways.some(Boolean)).then((on) => (on ? next() : res.status(404).json({ error: 'Not found', code: 'ITEMS_OFF' })), next);
router.post('/deals/:id/hold-permission', verifyToken, holdSwitch, validate(holdPermissionSchema), requireStepUp('allow_item_hold'), dealsRoute(async (req, res) => {
  res.status(201).json(await (await holdPermission(req)).give(req.user, req.params.id, req.body, { method: req.stepUp.method, device: req.session?.id || null }));
}));
// Other hours for the one that stands (docs/product/deal-agent/20-hold-hours-contract.md, section 3): read, then proved, as when they allowed it.
router.get('/deals/:id/hold-permission/hours', verifyToken, dealsRoute(async (req, res) => {
  res.json(await (await holdPermission(req)).hoursSheet(req.user, req.params.id));
}));
router.post('/deals/:id/hold-permission/hours/preview', verifyToken, validate(holdHoursSchema), dealsRoute(async (req, res) => {
  res.json(await (await holdPermission(req)).previewHours(req.user, req.params.id, req.body));
}));
router.post('/deals/:id/hold-permission/hours', verifyToken, holdSwitch, validate(holdHoursSchema), requireStepUp('allow_item_hold'), dealsRoute(async (req, res) => {
  res.json(await (await holdPermission(req)).changeHours(req.user, req.params.id, req.body, { method: req.stepUp.method, device: req.session?.id || null }));
}));
// What somebody allowed and what became of it stays readable for them, whatever is switched off since. Without one there is no trace of it.
router.get('/hold-receipts/:offerId', verifyToken, dealRoute(async () => true, OFF.deals, async (req, res) => {
  try { res.json(await require('../services/deals/spend/permission').receipt(req.user, req.params.offerId)); } catch (err) {
    if (err.code === 'RECEIPT_NOT_FOUND' && !(await dealsOn(req.user) || await itemDealsOn(req.user))) throw OFF.deals();
    throw err;
  }
}));
router.delete('/deals/:id/hold-permission', verifyToken, dealsRoute(async (req, res) => {
  res.json(await (await holdPermission(req, { given: true })).takeBack(req.user, req.params.id));
}));

router.post('/deals/:id/end', verifyToken, ruleRoute(async (req, res) => {
  res.json(await deals.end(req.user, req.params.id));
}));

// ─── Inside a business: another time for one visit ───────────────────────────
// services/ai/visitProposals.js. `business_id` is the business on the screen; it has to be the proposal's. An approval carries
// nothing else: the terms are the stored ones. With the switch off there is no trace of any of it.
const visitProposals = require('../services/ai/visitProposals');
const businessAskOn = asyncHandler(async (req, res, next) => {
  res.set('Cache-Control', 'private, no-store');
  if (!(await isFeatureEnabled(visitProposals.SWITCH, req.user))) return res.status(404).json({ error: 'Not found', code: 'BUSINESS_ASK_OFF' });
  return next();
});
const proposalRoute = (handler) => asyncHandler(async (req, res) => {
  try {
    await handler(req, res);
  } catch (err) {
    if (!err.statusCode || !err.code) throw err;
    res.status(err.statusCode).json({ error: err.code, code: err.code, message: err.message });
  }
});
const onScreen = Joi.object({ business_id: Joi.string().uuid().required() });
const screenBusiness = (req) => (typeof req.query.business_id === 'string' ? req.query.business_id : null);

router.get('/business/visits/:bookingId/times', verifyToken, businessAskOn, proposalRoute(async (req, res) => {
  res.json(await visitProposals.times(req.user, { bookingId: req.params.bookingId, businessId: screenBusiness(req) }));
}));
router.post('/business/visits/:bookingId/proposals', verifyToken, businessAskOn, validate(onScreen.keys({ start_at: Joi.string().isoDate().required() })), proposalRoute(async (req, res) => {
  const proposal = await visitProposals.propose(req.user, { bookingId: req.params.bookingId, businessId: req.body.business_id, startAt: req.body.start_at });
  res.status(201).json({ proposal });
}));
router.get('/business/proposals/:id', verifyToken, businessAskOn, proposalRoute(async (req, res) => {
  res.json({ proposal: await visitProposals.read(req.user, req.params.id, screenBusiness(req)) });
}));
// Moved: 200. Not known yet: 202, and GET says it later. Anything else: 409 with the reason, and nothing was changed.
router.post('/business/proposals/:id/approve', verifyToken, businessAskOn, validate(onScreen), proposalRoute(async (req, res) => {
  const proposal = await visitProposals.approve(req.user, req.params.id, req.body.business_id);
  if (proposal.status === 'moved') return res.json({ proposal });
  if (proposal.status === 'checking') return res.status(202).json({ proposal });
  return res.status(409).json({ error: proposal.code, code: proposal.code, message: proposal.message, proposal });
}));
router.post('/business/proposals/:id/dismiss', verifyToken, businessAskOn, validate(onScreen), proposalRoute(async (req, res) => {
  res.json({ proposal: await visitProposals.dismiss(req.user, req.params.id, req.body.business_id) });
}));

// Several visits of a day at once, planned in Ask (services/ai/visitMoves.js). The yes names its card, and one visit of it or none for
// all; the terms are the stored ones. 200 once anybody was asked, with `card_note` naming who wasn't; otherwise the reason.
router.post('/business/visit-moves/:cardId/ask', verifyToken, validate(onScreen.keys({ visit_id: Joi.string().uuid() })), proposalRoute(async (req, res) => {
  res.set('Cache-Control', 'private, no-store');
  res.json(await require('../services/ai/visitMoves').ask(req.user, req.params.cardId, { businessId: req.body.business_id, visitId: req.body.visit_id || null }));
}));

// ─── Audio Transcription ─────────────────────────────────────────────────────
// Claude takes no audio, and no speech-to-text service has replaced Whisper, so
// this answers "unavailable" at once rather than buffering a 25 MB upload only
// to refuse it. The voice-note button in the task composer (Open Gigs, a launch
// cut) is its only caller, and it already ignores a failed transcription.
router.post('/transcribe', verifyToken, aiDraftLimiter, (_req, res) => {
  res.status(503).json({ error: 'AI transcription service unavailable' });
});

module.exports = router;
