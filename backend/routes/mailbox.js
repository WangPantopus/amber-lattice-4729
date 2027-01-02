const express = require('express');
const rateLimit = require('express-rate-limit');
const multer = require('multer');
const router = express.Router();
const crypto = require('crypto');
const supabaseAdmin = require('../config/supabaseAdmin');
const homeRecordService = require('../services/homeRecordService');
const { notEndedYet } = require('../utils/homeAccessPolicy');
// canAccessMail: the per-item rule, shared with the v2 mailbox routes.
const { getAccessibleHomeIds, trustedHomeIdsOrThrow, hasVerifiedSenderHome, canSendToMailHome, canAccessMail, readableMail, homeMailFilter, visibleMailFilter,
  restorableMail, removedMailInfo, sendHomeMailRemovedNotice, MAIL_RESTORE_DAYS, restoreWindowOver,
  sendMailUnavailable, mailHomesOrThrow, MAIL_HOME_NEEDS_PROOF, onlyDelivered } = require('../utils/homeMailAccess');
// Mail comes in the morning (SRV-1): the delivery rule every writer follows.
const mailDelivery = require('../services/mailDelivery');
// What the apps read about a piece (SRV-2), and its kept "Pantopus read this for you" note.
const mailPiece = require('../services/mailPiece');
const mailSummaries = require('../services/mailSummaries');
const aiSetting = require('../services/pulse/aiSetting');
// Private enclosures (SRV-4).
const mailEnclosures = require('../services/mailEnclosures');
// A bill's invoice, read live (SRV-7).
const { attachInvoices } = require('../services/invoiceBills');
const { HOME_DOCUMENT_TYPES } = require('../utils/homeDocumentAccess');
const verifyToken = require('../middleware/verifyToken');
const validate = require('../middleware/validate');
const Joi = require('joi');
const logger = require('../utils/logger');
const { isIsoTime } = require('../utils/pagingValues');
const { checkHomePermission } = require('../utils/homePermissions');
const { getBusinessIdsWithPermissions } = require('../utils/businessPermissions');
const { VERIFICATION_RANK } = require('../utils/businessConstants');
const mailObjects = require('../services/mailObjectStorage');
const mailPrivateMedia = require('../services/mailPrivateMedia');
const notificationService = require('../services/notificationService');
const emailService = require('../services/emailService');
const smsService = require('../services/smsService');
const { isBlocked } = require('../services/blockService');
const cardNotice = require('../services/cardNotice');
const { skipForLaunchCut, areLaunchFeaturesEnabled, cardImprovementsOn, cardEverydayOn, cardGuestOpenEnabled, cardGuestSendEnabled, cardGuestPhotoEnabled, cardMediaFreeLimit } = require('../utils/featureFlags');
// Other people are named the way neighbors see them: by their Local Profile (a business by the business).
const { loadChatPeople, nameFor } = require('../services/chatPeople');
const { localDisplayNames } = require('../utils/identityProfiles');
const { maskContact } = require('../jobs/mailEscrowExpiry');
// Christmas cards (launch key holiday_cards): the season's pictures, arrivals and the sealed note.
const holidayCards = require('../services/holidayCards');
const cardOccasions = require('../services/cardOccasions');
const cardSheet = require('../services/cardSheet');
// The travelling card (launch key card_travel): towns, journeys and pass-ons.
const cardTravel = require('../services/cardTravel');
const cardEmail = require('../services/cardEmail');
const cardMedia = require('../services/holidayCardMedia');
const guestCardPhoto = require('../services/guestCardPhoto');
const cardVoice = require('../services/cardVoice');
const mailStamps = require('../services/mailStamps');
const mailClaimCode = require('../services/mailClaimCode');
const adminAlerts = require('../services/adminAlerts');
const { recordFunnelEvent } = require('../services/funnelEvents');
const { clientIpKey } = require('../utils/clientIpKey');
const { getPublicUrl } = require('../services/s3Service');
const { personFindableBy } = require('./mailCompose');
// A letter sent as a business names the business to everyone it reaches, never the person who sent it.
const { presentMailSender, presentMailSenders, nameMailSender, nameMailSenders, objectForRecipient, payloadForRecipient,
  sentAsBusiness, claimPageSender } = require('../utils/mailSenderView');

// ============ VALIDATION SCHEMAS ============

const HOME_ADDRESS_VERIFICATION_REQUIRED_CODE = 'HOME_ADDRESS_VERIFICATION_REQUIRED';
const HOME_ADDRESS_VERIFICATION_REQUIRED_MESSAGE =
  'Verify your home address before sending mail.';
const HOME_ADDRESS_VERIFICATION_REQUIRED_DETAIL =
  'Verify your home address before sending mail. Open Homes and finish address verification, then try sending again.';

const sendMailSchema = Joi.object({
  recipientUserId: Joi.string().uuid().optional(),
  recipientHomeId: Joi.string().uuid().optional(),
  recipientEmail: Joi.string().email().max(320).optional(),
  recipientPhone: Joi.string().pattern(/^\+?[1-9]\d{6,14}$/).optional(),
  destination: Joi.object({
    deliveryTargetType: Joi.string().valid('home', 'user').required(),
    homeId: Joi.string().uuid().required(),
    userId: Joi.string().uuid().optional(),
    attnUserId: Joi.string().uuid().optional(),
    attnLabel: Joi.string().max(255).allow('').optional(),
    visibility: Joi.string().valid('home_members', 'attn_only', 'attn_plus_admins').optional()
  }).optional(),
  type: Joi.string().valid(
    'ad', 'letter', 'bill', 'statement', 'notice',
    'package', 'newsletter', 'promotion', 'document', 'other'
  ).optional(),
  subject: Joi.string().max(500).optional(),
  content: Joi.string().optional(),
  attachments: Joi.array().items(Joi.string().uri()).optional(),
  senderBusinessName: Joi.string().max(255).optional(),
  senderAddress: Joi.string().optional(),
  payoutAmount: Joi.number().min(0).max(10).optional(),
  ackRequired: Joi.boolean().optional(),
  category: Joi.string().max(100).optional(),
  tags: Joi.array().items(Joi.string()).optional(),
  priority: Joi.string().valid('low', 'normal', 'high', 'urgent').optional(),
  expiresAt: Joi.date().iso().optional(),
  recipient: Joi.object({
    mode: Joi.string().valid('self', 'user', 'home').optional(),
    userId: Joi.string().uuid().optional(),
    homeId: Joi.string().uuid().optional()
  }).optional(),
  envelope: Joi.object({
    type: Joi.string().valid(
      'ad', 'letter', 'bill', 'statement', 'notice',
      'package', 'newsletter', 'promotion', 'document', 'other'
    ).optional(),
    subject: Joi.string().max(500).optional(),
    attachments: Joi.array().items(Joi.string().uri()).optional(),
    senderBusinessName: Joi.string().max(255).optional(),
    senderAddress: Joi.string().optional(),
    payoutAmount: Joi.number().min(0).max(10).optional(),
    ackRequired: Joi.boolean().optional(),
    category: Joi.string().max(100).optional(),
    tags: Joi.array().items(Joi.string()).optional(),
    priority: Joi.string().valid('low', 'normal', 'high', 'urgent').optional(),
    expiresAt: Joi.date().iso().optional()
  }).optional(),
  object: Joi.object({
    format: Joi.string().valid('mailjson_v1', 'html', 'markdown', 'plain_text', 'pdf', 'binary').optional(),
    mimeType: Joi.string().max(255).optional(),
    title: Joi.string().max(500).optional(),
    content: Joi.string().allow('').optional(),
    attachments: Joi.array().items(Joi.string().uri()).optional(),
    payload: Joi.object({
      stationeryTheme: Joi.string().max(100).optional(),
      inkSelection: Joi.string().max(100).optional(),
      outcomes: Joi.array().items(
        Joi.string().valid(
          'pay_now', 'acknowledge', 'remind_later',
          'save_to_records', 'create_task', 'sign_confirm', 'just_read'
        )
      ).optional(),
      voicePostscriptUri: Joi.string().uri().optional(),
    }).unknown(true).optional()
  }).optional(),
  policy: Joi.object({
    payoutAmount: Joi.number().min(0).max(10).optional(),
    ackRequired: Joi.boolean().optional()
  }).optional(),
  tracking: Joi.object().unknown(true).optional()
}).unknown(false);

const createCampaignSchema = Joi.object({
  name: Joi.string().min(3).max(255).required(),
  description: Joi.string().optional(),
  targetCities: Joi.array().items(Joi.string()).optional(),
  targetStates: Joi.array().items(Joi.string()).optional(),
  targetZipcodes: Joi.array().items(Joi.string()).optional(),
  targetLocation: Joi.object({
    latitude: Joi.number().min(-90).max(90).required(),
    longitude: Joi.number().min(-180).max(180).required()
  }).optional(),
  targetRadiusMeters: Joi.number().min(1000).max(100000).optional(),
  budgetTotal: Joi.number().min(10).required(),
  pricePerView: Joi.number().min(0.01).max(1).default(0.10),
  startsAt: Joi.date().iso().optional(),
  endsAt: Joi.date().iso().optional()
});

const updatePreferencesSchema = Joi.object({
  receiveAds: Joi.boolean().optional(),
  receive_ads: Joi.boolean().optional(),
  receivePromotions: Joi.boolean().optional(),
  receive_promotions: Joi.boolean().optional(),
  receiveNewsletters: Joi.boolean().optional(),
  receive_newsletters: Joi.boolean().optional(),
  maxAdsPerDay: Joi.number().min(0).max(20).optional(),
  max_ads_per_day: Joi.number().min(0).max(20).optional(),
  preferredAdCategories: Joi.array().items(Joi.string()).optional(),
  preferred_ad_categories: Joi.array().items(Joi.string()).optional(),
  blockedSenders: Joi.array().items(Joi.string().uuid()).optional(),
  blocked_senders: Joi.array().items(Joi.string().uuid()).optional(),
  emailNotifications: Joi.boolean().optional(),
  email_notifications: Joi.boolean().optional(),
  pushNotifications: Joi.boolean().optional(),
  push_notifications: Joi.boolean().optional()
});

const seedMailboxSchema = Joi.object({
  count: Joi.number().integer().min(1).max(100).default(12),
  clearExisting: Joi.boolean().default(false)
});

const startReadSessionSchema = Joi.object({
  clientMeta: Joi.object().optional().default({})
});

const closeReadSessionSchema = Joi.object({
  activeTimeMs: Joi.number().integer().min(0).max(86400000).default(0),
  maxScrollPercent: Joi.number().min(0).max(100).optional(),
  eventMeta: Joi.object().optional().default({})
});

const createMailLinkSchema = Joi.object({
  targetType: Joi.string().valid('bill', 'issue', 'package', 'document', 'task').required(),
  targetId: Joi.string().uuid().required(),
  createdBy: Joi.string().valid('system', 'user').optional()
});

// ============ HELPER FUNCTIONS ============

/**
 * Format location for PostGIS
 */
const formatLocationForDB = (latitude, longitude) => {
  return `POINT(${longitude} ${latitude})`;
};

/**
 * Get or create user mail preferences
 */
const getUserPreferences = async (userId) => {
  let { data: prefs, error } = await supabaseAdmin
    .from('MailPreferences')
    .select('*')
    .eq('user_id', userId)
    .single();

  if (error && error.code === 'PGRST116') {
    // Create default preferences
    const { data: newPrefs, error: createError } = await supabaseAdmin
      .from('MailPreferences')
      .insert({ user_id: userId })
      .select()
      .single();

    if (createError) {
      logger.error('Error creating preferences', { error: createError.message, userId });
      return null;
    }
    return newPrefs;
  }

  return prefs;
};

const TEST_MAIL_TYPES = [
  'letter',
  'bill',
  'statement',
  'notice',
  'package',
  'newsletter',
  'ad',
  'promotion',
  'document',
  'other'
];

const buildSeedMailItem = (userId, index) => {
  const type = TEST_MAIL_TYPES[index % TEST_MAIL_TYPES.length];
  const now = Date.now();
  const hoursAgo = index * 3;
  const createdAt = new Date(now - hoursAgo * 60 * 60 * 1000).toISOString();

  const subjectByType = {
    letter: 'Welcome to your digital mailbox',
    bill: 'Utility bill due reminder',
    statement: 'Monthly statement available',
    notice: 'Building maintenance notice',
    package: 'Package delivery update',
    newsletter: 'Local weekly digest',
    ad: 'Local offer: coffee and bakery',
    promotion: 'Limited-time local discount',
    document: 'Important document for your records',
    other: 'Mailbox test message'
  };

  const contentByType = {
    letter: 'This is a seeded personal letter used to test mailbox rendering.',
    bill: 'A sample bill with due date and amount sections for UI testing.',
    statement: 'This statement includes summary details and recent activity.',
    notice: 'Please note scheduled maintenance in your area tomorrow morning.',
    package: 'Your package is out for delivery and should arrive today.',
    newsletter: 'Top local updates and community highlights for this week.',
    ad: 'View this ad and earn mailbox credits in your test environment.',
    promotion: 'Use promo code LOCAL10 for a seeded mailbox test promotion.',
    document: 'Attached is a test document record for mailbox validation.',
    other: 'General seeded message used for mailbox state testing.'
  };

  const isAdType = type === 'ad';
  const isPromotion = type === 'promotion';
  const viewed = index % 4 === 0;
  const archived = index % 11 === 0;
  const starred = index % 5 === 0;

  return {
    recipient_user_id: userId,
    type,
    subject: subjectByType[type],
    content: contentByType[type],
    sender_business_name: isAdType || isPromotion ? 'Pantopus Local Partners' : 'Pantopus',
    sender_address: 'Pantopus HQ',
    attachments: [],
    viewed,
    viewed_at: viewed ? createdAt : null,
    archived,
    starred,
    payout_amount: isAdType ? 0.10 : null,
    payout_status: isAdType && viewed ? 'pending' : null,
    category: isAdType || isPromotion ? 'local-services' : 'general',
    tags: ['seed_mailbox'],
    priority: index % 9 === 0 ? 'high' : 'normal',
    expires_at: isAdType || isPromotion
      ? new Date(now + (72 - index) * 60 * 60 * 1000).toISOString()
      : null,
    created_at: createdAt
  };
};

/**
 * Log a mail event to the MailEvent table (fire-and-forget).
 */
async function logMailEvent(eventType, mailId, userId, metadata = {}) {
  try {
    await supabaseAdmin
      .from('MailEvent')
      .insert({ event_type: eventType, mail_id: mailId, user_id: userId, metadata });
  } catch (err) {
    logger.error('Failed to log mail event', { eventType, mailId, err: err.message });
  }
}

const DEFAULT_MAIL_TYPE = 'letter';
// What a person (not a business) can send: a letter. Bills, statements, notices, packages, newsletters, ads and
// promotions come from a business.
const PERSON_MAIL_TYPES = new Set(['letter']);
const DEFAULT_MAIL_PRIORITY = 'normal';
const MAIL_OBJECT_FORMATS = ['mailjson_v1', 'html', 'markdown', 'plain_text', 'pdf', 'binary'];
const MAILBOX_SCOPES = ['personal', 'home', 'all'];
const MIME_BY_MAIL_OBJECT_FORMAT = {
  mailjson_v1: 'application/json',
  html: 'text/html',
  markdown: 'text/markdown',
  plain_text: 'text/plain',
  pdf: 'application/pdf',
  binary: 'application/octet-stream'
};
const CONTENT_RENDER_FORMATS = ['plain_text', 'markdown', 'html'];
const MAIL_DELIVERY_TARGET_TYPES = ['home', 'user'];
const MAIL_DELIVERY_VISIBILITIES = ['home_members', 'attn_only', 'attn_plus_admins'];
const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const MAIL_TYPE_TO_DELIVERABLE_TYPE = {
  statement: 'bill',
  newsletter: 'book',
  document: 'packet',
  package: 'packet',
  promotion: 'promotion',
  ad: 'promotion',
  notice: 'notice',
  bill: 'bill',
  letter: 'letter',
  other: 'other'
};
const MAIL_TYPES_LABEL_FALLBACK = {
  ad: 'Ad',
  letter: 'Letter',
  bill: 'Bill',
  statement: 'Statement',
  notice: 'Notice',
  package: 'Package',
  newsletter: 'Newsletter',
  promotion: 'Promotion',
  document: 'Document',
  other: 'Mail'
};
const DELIVERABLE_PRIMARY_ACTION_BY_TYPE = {
  letter: 'open',
  bill: 'view_bill',
  packet: 'open_packet',
  book: 'read',
  notice: 'review',
  promotion: 'open',
  other: 'open'
};
const DELIVERABLE_ACTION_REQUIRED_TYPES = new Set(['bill', 'notice']);

// ── Escrow constants ─────────────────────────────────────────
const ESCROW_EXPIRY_DAYS = 90;
const ESCROW_MAX_UNIQUE_CONTACTS_PER_WEEK = 3;
const ESCROW_MAX_SENDS_PER_CONTACT_DAYS = 30;

// The link emailed or texted to someone not on Pantopus (services/cardEmail).
const { escrowClaimLink } = cardEmail;

// The claim token travels only in the link; the letter keeps its SHA-256 (services/mailClaimCode, shared with the
// one-time code that opens it).
const { hashClaimToken, claimTokenMatches } = mailClaimCode;

// A wrong id or token, and a letter that was never escrowed, get the same answer: the link doesn't work.
const sendClaimLinkInvalid = (res) =>
  res.status(404).json({ error: 'This letter link doesn’t work. Check that you opened the whole link.', code: 'MAIL_LINK_INVALID' });

// Why a claim link no longer opens its letter, or null while the letter waits. Past its 90 days it is expired even
// before the daily job (jobs/mailEscrowExpiry) marks it. A Christmas card says card (and `card: true` in the answer).
function closedEscrowReason(mail) {
  const card = Boolean(mail.mail_extracted?.card);
  const thing = card ? 'card' : 'letter';
  const closed = (status, error, code) => ({ status, error, code, ...(card ? { card: true } : {}) });
  if (mail.escrow_status === 'claimed') {
    if (holidayCards.isByLink(mail)) {
      return closed(409, 'Someone already opened this card. A card goes to one person.', 'MAIL_CLAIMED');
    }
    return closed(409, `This ${thing} has already been added to a mailbox.`, 'MAIL_CLAIMED');
  }
  if (mail.escrow_status === 'withdrawn') {
    // Reported from its own link (a card made before signing up): closed for whoever has the link.
    if (mail.mail_extracted?.card?.withdrawn?.reason === 'reported') {
      return closed(410, 'This card was reported, so it’s closed.', 'MAIL_WITHDRAWN');
    }
    if ((mail.mail_extracted?.card?.withdrawn || mail.mail_extracted?.withdrawn)?.reason === 'blocked') {
      return closed(410, `This ${thing} is no longer available.`, 'MAIL_WITHDRAWN');
    }
    return closed(410, `The sender took this ${thing} back.`, 'MAIL_WITHDRAWN');
  }
  if (mail.escrow_status === 'expired' || (mail.escrow_expires_at && new Date(mail.escrow_expires_at) <= new Date())) {
    return closed(410, `This ${thing} waited 90 days for you and has expired.`, 'MAIL_EXPIRED');
  }
  return null;
}

// Whether a waiting (escrow) Christmas card is still sealed: honors sealed_until once Christmas morning passes. A card
// for another day (services/cardOccasions) opens by its reader's own clock: `timeZone`, as their page says it.
function isCardEscrowSealed(mail, now = new Date(), timeZone = null) {
  const card = mail?.mail_extracted?.card;
  if (!card) return false;
  if (card.sealed_until) return holidayCards.isSealed(mail, now, timeZone);
  return card.arrival === 'sealed_christmas';
}

// A real recipient name to write on a guest envelope (never a masked email address).
function guestEnvelopeName(card) {
  const raw = typeof card?.to_name === 'string' ? card.to_name.trim() : '';
  // A link went to no address: its name is the one its sender wrote on the envelope, whatever it holds.
  if (card?.by_link) return raw || null;
  if (!raw || raw.includes('@') || raw.includes('***')) return null;
  return raw;
}

// The front of a card on its link's page (GET /claim/:mailId) and on Look it over's picture of that page: the stock
// picture the sender picked, as the public /cards/<slug> page draws it, from the season's list alone (never the
// stored caption). Nothing of the note, the signature, the sender's own photo or voice. A card sealed until Christmas
// shows no front (null), and neither does a picture that isn't on the list.
function cardLinkFront(card, sealed = card?.arrival === 'sealed_christmas') {
  if (!card || sealed) return null;
  // A catalog card or a thank-you card; never the photo card, whose front is the sender's own (pictureDesign). An
  // occasion's card has the line that occasion prints under the picture.
  const design = card.occasion ? holidayCards.occasionDesign(cardOccasions.occasionOf(card.occasion), card.design) : holidayCards.pictureDesign(card.design);
  if (!design) return null;
  return { design: design.id, caption: design.caption, ...(design.credit ? { credit: design.credit } : {}),
    paper: design.paper, table: design.table || null, mood: design.mood || null };
}

// The name on a card or a letter for the one it goes to (null: an address, or a whole home): the one its sender signs with
// (utils/shownNames.js signedMail).
function signedName(senderId, readerId) {
  return nameFor(readerId, senderId, 'Someone', { because: 'signedMail' });
}

// Who a letter a person sent in their own name is from on its link's page (GET /claim/:mailId), and on a card's look
// before it's sent (POST /cards/preview): the name neighbors see (their Local Profile) and whether they still have a
// verified home.
async function claimPagePerson(senderUserId, storedDisplay) {
  // No account behind it: a card made before signing up, or one whose sender's account is gone.
  if (!senderUserId) return { senderName: storedDisplay || 'Someone nearby', senderVerified: false };
  const person = (await loadChatPeople([senderUserId], { because: 'signedMail' })).get(String(senderUserId));
  return {
    senderName: person?.displayName || storedDisplay || 'Someone nearby',
    // A personal letter needs a verified home to be sent (POST /send); this says whether the sender still has one.
    senderVerified: await hasVerifiedSenderHome(senderUserId),
  };
}

/**
 * Normalize an escrow contact for consistent storage and comparison.
 * Emails: lowercased. Phones: digits only with leading +.
 */
function normalizeEscrowContact(contact) {
  if (!contact) return contact;
  if (contact.includes('@')) return contact.toLowerCase().trim();
  // Phone: keep only digits, prepend + if missing
  const digits = contact.replace(/\D/g, '');
  return `+${digits}`;
}

/**
 * Check escrow rate limits for non-user sends.
 * @param {string} senderId
 * @param {string} contact - email or phone
 * @param {string[]} [earlier] - contacts before this one on the same list of Christmas cards (POST /cards/batch)
 * @param {Object} [opts]
 * @param {boolean} [opts.stamps] - a Christmas card sent with digital stamps (mailStamps.enabled): every card takes a
 *   stamp, so past the first 3 new addresses a week, each new address needs a card that's still out to every address
 *   past those 3. Cards taken back (their stamps came back) keep counting as new addresses, so the free stamps can't be
 *   sent, taken back and sent again to email stranger after stranger.
 * @returns {Promise<{ allowed: boolean, reason?: string,
 *   limit?: 'same_contact' | 'same_contact_scheduled' | 'same_contact_unsent' | 'weekly' }>}
 */
const checkEscrowRateLimits = async (senderId, contact, earlier = [], { stamps = false } = {}) => {
  const oneWeekAgo = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000).toISOString();
  const thirtyDaysAgo = new Date(Date.now() - ESCROW_MAX_SENDS_PER_CONTACT_DAYS * 24 * 60 * 60 * 1000).toISOString();

  // Check: max 1 send to the same contact per 30 days. A Christmas card taken back whose email never went out
  // (services/cardEmail) reached nobody, so it doesn't count: they can fix it and send it again.
  const { data: sameContact, error: sameError } = await supabaseAdmin
    .from('Mail')
    .select('id, escrow_status, mail_extracted')
    .eq('sender_user_id', senderId)
    .eq('escrow_recipient_contact', contact)
    .gte('created_at', thirtyDaysAgo)
    .limit(20);
  if (sameError) throw new Error(sameError.message);

  const blocking = (sameContact || []).filter((row) => row.escrow_status !== 'withdrawn' || holidayCards.emailWent(row));
  if (blocking.length) {
    // A card still waiting whose email hasn't gone out yet: set for a later 7 a.m. (it will go), or one that didn't go
    // (its sender emails that one again from Sent, or takes it back).
    const unsent = blocking.every((row) => row.escrow_status === 'pending' && !holidayCards.emailWent(row));
    const scheduled = unsent && blocking.some((row) => holidayCards.emailSendAt(row));
    return { allowed: false, limit: scheduled ? 'same_contact_scheduled' : unsent ? 'same_contact_unsent' : 'same_contact',
      reason: 'You can only send to the same non-Pantopus contact once every 30 days.' };
  }

  // Check: max 3 unique non-user contacts per week (with stamps, 3 plus the addresses whose cards are still out). A
  // Christmas card taken back before its email went (set for a later 7 a.m., or its email failed) emailed nobody, so it
  // isn't counted at all.
  const { data: escrowRows, error: recentError } = await supabaseAdmin
    .from('Mail')
    .select('escrow_recipient_contact, escrow_status, mail_extracted')
    .eq('sender_user_id', senderId)
    .not('escrow_recipient_contact', 'is', null)
    .gte('created_at', oneWeekAgo);
  if (recentError) throw new Error(recentError.message);
  const recentEscrows = (escrowRows || []).filter((row) => row.escrow_status !== 'withdrawn' || holidayCards.emailWent(row));

  const uniqueContacts = new Set([...(recentEscrows || []).map(r => r.escrow_recipient_contact), ...earlier]);
  const stillOut = stamps
    ? new Set([...(recentEscrows || []).filter((r) => ['pending', 'claimed'].includes(r.escrow_status))
      .map((r) => r.escrow_recipient_contact), ...earlier])
    : new Set();
  // If this contact is already in the set, it doesn't count as a new unique contact
  if (!uniqueContacts.has(contact) && uniqueContacts.size >= ESCROW_MAX_UNIQUE_CONTACTS_PER_WEEK + stillOut.size) {
    return { allowed: false, limit: 'weekly', reason: 'You can send to at most 3 new non-Pantopus contacts per week.' };
  }

  return { allowed: true };
};

const buildMailExcerpt = (content, maxLength = 280) => {
  const normalized = String(content || '')
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return normalized.slice(0, maxLength);
};

const toDeliverableType = (mailType) => {
  return MAIL_TYPE_TO_DELIVERABLE_TYPE[mailType] || 'other';
};

const toPrimaryAction = (deliverableType) => {
  return DELIVERABLE_PRIMARY_ACTION_BY_TYPE[deliverableType] || 'open';
};

const normalizeSendMailPayload = (rawBody, senderId) => {
  const body = rawBody || {};
  const structuredDestination = body.destination || {};
  const structuredRecipient = body.recipient || {};
  const structuredEnvelope = body.envelope || {};
  const structuredObject = body.object || {};
  const structuredPolicy = body.policy || {};

  let recipientUserId = body.recipientUserId || null;
  let recipientHomeId = body.recipientHomeId || null;
  // Someone who isn't on Pantopus, by email or phone: the letter waits in escrow until they claim it (POST /send).
  const contactRecipient = body.recipientEmail || body.recipientPhone || null;

  if (structuredRecipient.mode === 'self') {
    recipientUserId = senderId;
    recipientHomeId = null;
  } else if (structuredRecipient.mode === 'user') {
    recipientUserId = structuredRecipient.userId || recipientUserId;
    recipientHomeId = null;
  } else if (structuredRecipient.mode === 'home') {
    recipientHomeId = structuredRecipient.homeId || recipientHomeId;
    recipientUserId = null;
  } else {
    recipientUserId = structuredRecipient.userId || recipientUserId;
    recipientHomeId = structuredRecipient.homeId || recipientHomeId;
  }

  const hasStructuredDestination = Boolean(
    structuredDestination &&
    (
      structuredDestination.deliveryTargetType ||
      structuredDestination.homeId ||
      structuredDestination.userId ||
      structuredDestination.attnUserId ||
      structuredDestination.attnLabel ||
      structuredDestination.visibility
    )
  );

  let deliveryTargetType = null;
  let deliveryTargetId = null;
  let addressHomeId = null;
  let attnUserId = null;
  let attnLabel = null;
  let deliveryVisibility = null;

  if (hasStructuredDestination) {
    if (!MAIL_DELIVERY_TARGET_TYPES.includes(structuredDestination.deliveryTargetType)) {
      throw new Error('Please choose whether this mail goes to a home or a person.');
    }
    if (!structuredDestination.homeId) {
      throw new Error('Please choose which home to send this mail to.');
    }

    deliveryTargetType = structuredDestination.deliveryTargetType;
    addressHomeId = structuredDestination.homeId;
    attnUserId = structuredDestination.attnUserId || null;
    attnLabel = (structuredDestination.attnLabel || '').trim() || null;
    deliveryVisibility = structuredDestination.visibility || null;

    if (deliveryTargetType === 'home') {
      recipientHomeId = structuredDestination.homeId;
      recipientUserId = null;
      deliveryTargetId = structuredDestination.homeId;
      deliveryVisibility = deliveryVisibility || 'home_members';
      if (!attnLabel && !attnUserId) {
        attnLabel = 'Current Resident';
      }
    } else {
      const destinationUserId = structuredDestination.userId || structuredRecipient.userId || recipientUserId;
      if (!destinationUserId) {
        throw new Error('Please choose who this mail is for.');
      }
      recipientUserId = destinationUserId;
      recipientHomeId = null;
      deliveryTargetId = destinationUserId;
      attnUserId = attnUserId || destinationUserId;
      deliveryVisibility = deliveryVisibility || 'attn_only';
    }

    if (!MAIL_DELIVERY_VISIBILITIES.includes(deliveryVisibility)) {
      throw new Error('Please choose who can see this mail at the home.');
    }
  } else {
    if (!recipientUserId && !recipientHomeId && !contactRecipient) {
      throw new Error('Please choose who this mail is for.');
    }

    if (recipientUserId) {
      deliveryTargetType = 'user';
      deliveryTargetId = recipientUserId;
      addressHomeId = recipientHomeId || null;
      attnUserId = recipientUserId;
      deliveryVisibility = 'attn_only';
    } else if (recipientHomeId) {
      deliveryTargetType = 'home';
      deliveryTargetId = recipientHomeId;
      addressHomeId = recipientHomeId;
      deliveryVisibility = 'home_members';
      attnLabel = 'Current Resident';
    }
    // Otherwise the letter is for contactRecipient and has no delivery target until it is claimed.
  }

  if (!recipientUserId && !recipientHomeId && !contactRecipient) {
    throw new Error('Please choose who this mail is for.');
  }

  const type = structuredEnvelope.type || body.type || DEFAULT_MAIL_TYPE;
  const subject = structuredEnvelope.subject ?? body.subject ?? structuredObject.title ?? null;
  const priority = structuredEnvelope.priority || body.priority || DEFAULT_MAIL_PRIORITY;
  const category = structuredEnvelope.category ?? body.category ?? null;
  const tags = structuredEnvelope.tags || body.tags || [];
  const expiresAt = structuredEnvelope.expiresAt || body.expiresAt || null;
  const senderBusinessName = structuredEnvelope.senderBusinessName ?? body.senderBusinessName ?? null;
  const senderAddress = structuredEnvelope.senderAddress ?? body.senderAddress ?? null;
  const payoutAmount = structuredPolicy.payoutAmount ?? structuredEnvelope.payoutAmount ?? body.payoutAmount ?? null;
  const attachmentList =
    structuredObject.attachments ||
    structuredEnvelope.attachments ||
    body.attachments ||
    [];
  // Private enclosures (SRV-4): the sender's own uploads, by signed reference; anything else is an older public
  // address. A reference that isn't this sender's own upload refuses the send.
  const { urls: attachments, enclosures, refused } = mailEnclosures.fromAttachments(attachmentList, senderId);
  if (refused.length) {
    throw new Error("One of the files can't be sent with this letter. Attach it again and try once more.");
  }

  const contentCandidate = (
    structuredObject.content ??
    (structuredObject.payload && typeof structuredObject.payload.content === 'string' ? structuredObject.payload.content : undefined) ??
    body.content
  );
  const content = typeof contentCandidate === 'string' ? contentCandidate : '';

  if (!content.trim()) {
    throw new Error('Your mail needs a message. Please write something before sending.');
  }

  const requestedFormat = structuredObject.format || 'mailjson_v1';
  const objectFormat = MAIL_OBJECT_FORMATS.includes(requestedFormat) ? requestedFormat : 'mailjson_v1';
  const objectMimeType = structuredObject.mimeType || MIME_BY_MAIL_OBJECT_FORMAT[objectFormat] || 'application/json';
  const deliverableType = toDeliverableType(type);
  const primaryAction = toPrimaryAction(deliverableType);
  const displayTitle = subject || structuredObject.title || `${MAIL_TYPES_LABEL_FALLBACK[type] || 'Mail'} delivery`;
  const previewText = buildMailExcerpt(content, 140);
  const outcomes = Array.isArray(structuredObject?.payload?.outcomes) ? structuredObject.payload.outcomes : [];
  const actionRequired = DELIVERABLE_ACTION_REQUIRED_TYPES.has(deliverableType);
  const ackRequired = Boolean(
    body.ackRequired ||
    structuredEnvelope.ackRequired ||
    structuredPolicy.ackRequired ||
    structuredObject?.payload?.ackRequired ||
    outcomes.includes('acknowledge') ||
    outcomes.includes('sign_confirm')
  );
  const ackStatus = ackRequired ? 'pending' : null;

  // Override primary_action to 'pay' when pay_now outcome is set and amount is valid
  const hasPay = outcomes.includes('pay_now') && payoutAmount != null && payoutAmount > 0;
  const resolvedPrimaryAction = hasPay ? 'pay' : primaryAction;

  // Compose metadata — store stationery/ink in extractedData for quick access
  // A sender never sets what only the server writes (the kept note, Pantopus's mark, enclosures): services/mailPiece.
  const rawExtracted = mailPiece.withoutServerKeys(
    structuredObject?.payload?.extractedData || structuredObject?.payload?.extraction || null);
  const composeMetadata = {};
  if (structuredObject?.payload?.stationeryTheme) {
    composeMetadata.stationeryTheme = structuredObject.payload.stationeryTheme;
  }
  if (structuredObject?.payload?.inkSelection) {
    composeMetadata.inkSelection = structuredObject.payload.inkSelection;
  }
  if (structuredObject?.payload?.voicePostscriptUri) {
    composeMetadata.voicePostscriptUri = structuredObject.payload.voicePostscriptUri;
  }
  if (outcomes.length > 0) {
    composeMetadata.outcomes = outcomes;
  }
  if (enclosures.length > 0) {
    composeMetadata.enclosures = enclosures;
  }
  const extractedData = (rawExtracted || Object.keys(composeMetadata).length > 0)
    ? { ...(rawExtracted || {}), ...composeMetadata }
    : null;

  const objectPayload = {
    version: 'mailjson_v1',
    objectFormat,
    mimeType: objectMimeType,
    envelope: {
      type,
      subject,
      attachments,
      senderBusinessName,
      senderAddress,
      category,
      tags,
      priority,
      expiresAt
    },
    recipient: {
      mode: structuredRecipient.mode || (recipientHomeId ? 'home' : 'user'),
      userId: recipientUserId,
      homeId: recipientHomeId,
      deliveryTargetType,
      deliveryTargetId,
      addressHomeId,
      attnUserId,
      attnLabel,
      visibility: deliveryVisibility
    },
    policy: structuredPolicy,
    tracking: body.tracking || null,
    body: {
      content,
      payload: structuredObject.payload || null
    },
    createdAt: new Date().toISOString()
  };

  return {
    recipientUserId,
    recipientHomeId,
    deliveryTargetType,
    deliveryTargetId,
    addressHomeId,
    attnUserId,
    attnLabel,
    deliveryVisibility,
    deliverableType,
    displayTitle,
    previewText,
    primaryAction: resolvedPrimaryAction,
    actionRequired,
    ackRequired,
    ackStatus,
    extractedData,
    outcomes,
    type,
    subject,
    content,
    attachments,
    senderBusinessName,
    senderAddress,
    payoutAmount,
    category,
    tags,
    priority,
    expiresAt,
    objectPayload
  };
};


const getHomeForRouting = async (homeId) => {
  if (!homeId) return null;
  const { data: home } = await supabaseAdmin
    .from('Home')
    .select('id, owner_id, home_status, security_state')
    .eq('id', homeId)
    .single();

  if (!home || ['archived', 'merged'].includes(home.home_status)
    || ['frozen', 'frozen_silent', 'disputed'].includes(home.security_state)) return null;
  return home;
};

// Who may send a letter to a Home: anyone who can open the Home's mail (the
// Home mail rule), and its owners, the same test as isUserLinkedToHome. It used
// finance.view, which only owners hold, so a resident could not write to their
// own Home.
const hasHomeAccess = async (homeId, userId) => {
  const home = await getHomeForRouting(homeId);
  if (!home) {
    return { allowed: false, home: null };
  }

  return { allowed: await isUserLinkedToHome(home, userId)
    || (areLaunchFeaturesEnabled('mail_extras') && await canSendToMailHome(homeId, userId)), home };
};

// "Lives at this home" for a letter addressed to a person at a Home: they can
// open this Home's mail under the Home mail rule (utils/homeMailAccess), or
// they own it. It used finance.view, which only owners hold, so a letter to any
// other resident was refused.
const isUserLinkedToHome = async (home, userId) => {
  if (!home || !userId) return false;
  if ((await trustedHomeIdsOrThrow(userId)).includes(home.id)) return true;
  const access = await checkHomePermission(home.id, userId);
  return access.hasAccess === true && access.isOwner === true;
};


const sendHomeVerificationRequired = (res) =>
  res.status(403).json({
    error: HOME_ADDRESS_VERIFICATION_REQUIRED_MESSAGE,
    message: HOME_ADDRESS_VERIFICATION_REQUIRED_DETAIL,
    code: HOME_ADDRESS_VERIFICATION_REQUIRED_CODE,
  });

const normalizeBusinessName = (name) => String(name || '').trim().replace(/\s+/g, ' ').toLowerCase();

// The businesses a user may send mail as: business IAM 'mail.send' (owners always may), each with its own name and
// whether it is verified (document- or government-verified). Compose lists them in its "Send as" picker.
const listSenderBusinesses = async (senderId) => {
  const businessIds = await getBusinessIdsWithPermissions(senderId, ['mail.send']);
  if (businessIds.length === 0) return [];
  const [{ data: businesses, error }, { data: profiles }] = await Promise.all([
    supabaseAdmin.from('User').select('id, name').in('id', businessIds).eq('account_type', 'business'),
    supabaseAdmin.from('BusinessProfile').select('business_user_id, verification_status').in('business_user_id', businessIds),
  ]);
  if (error) {
    logger.warn('Sender business lookup failed', { senderId, error: error.message });
    return [];
  }
  const statusById = new Map((profiles || []).map((profile) => [profile.business_user_id, profile.verification_status]));
  return (businesses || [])
    .filter((business) => typeof business.name === 'string' && business.name.trim())
    .map((business) => ({
      id: business.id,
      name: business.name.trim(),
      verified: (VERIFICATION_RANK[statusById.get(business.id)] || 0) >= VERIFICATION_RANK.document_verified,
    }))
    .sort((a, b) => a.name.localeCompare(b.name));
};

// A letter names a business as its sender only when it is one of listSenderBusinesses. The requested name only picks
// among them; the letter then carries the business's own name. It is 'verified_business' only when that business is
// verified. Otherwise the letter goes out under the sender's own name and the requested name is not stored.
const resolveSenderBusiness = async (senderId, requestedName) => {
  const wanted = normalizeBusinessName(requestedName);
  if (!wanted) return null;
  const businesses = await listSenderBusinesses(senderId);
  return businesses.find((business) => normalizeBusinessName(business.name) === wanted) || null;
};


// Home letters are filtered by the Home mail rule (utils/homeMailAccess, M01):
// a member sees the household's letters and their own, not a letter addressed
// to another member or for another member's attention only.
const applyMailboxScopeToQuery = (query, { scope, userId, homeId, accessibleHomeIds }) => {
  // Deleted letters (recoverable for 30 days) and dismissed ones leave the
  // lists and their counts, and a piece waiting for its morning round isn't
  // there yet (SRV-1).
  query = onlyDelivered(query.is('deleted_at', null).or('lifecycle.is.null,lifecycle.neq.shredded'));
  if (scope === 'home') {
    return query.eq('recipient_home_id', homeId).or(homeMailFilter(homeId, userId));
  }

  if (scope === 'all') {
    if (!accessibleHomeIds || accessibleHomeIds.length === 0) {
      return query.eq('recipient_user_id', userId);
    }
    return query.or(visibleMailFilter(userId, accessibleHomeIds));
  }

  return query.eq('recipient_user_id', userId);
};

// A letter sent as a business (businessId) names the business in its payload, which recipients read. The letter is
// stored privately under a key that names no one (services/mailObjectStorage); created_by_user_id keeps the person.
const createMailObject = async ({
  senderId,
  businessId = null,
  objectPayload
}) => {
  const payload = {
    ...objectPayload,
    sender: {
      ...(objectPayload?.sender || {}),
      senderUserId: businessId || senderId
    }
  };

  const serialized = JSON.stringify(payload || {});
  const buffer = Buffer.from(serialized, 'utf8');
  const sha256 = crypto.createHash('sha256').update(buffer).digest('hex');
  const id = crypto.randomUUID();
  const stored = await mailObjects.store(id, buffer, sha256);

  const { data: objectRow, error } = await supabaseAdmin
    .from('MailObject')
    .insert({
      id,
      created_by_user_id: senderId,
      ...stored,
      format: 'mailjson_v1',
      mime_type: 'application/json',
      size_bytes: buffer.length,
      sha256,
      status: 'ready',
      uploaded_at: new Date().toISOString()
    })
    .select()
    .single();

  if (error) {
    await mailObjects.remove(stored);
    logger.error('MailObject insert failed', { error: error.message, objectId: id, senderId });
    throw new Error('Failed to persist mail object metadata');
  }

  return { objectId: objectRow.id };
};

const insertMailWithCompatibility = async (stored, { delivery = null } = {}) => {
  // Every piece follows the morning delivery rule (SRV-1, services/mailDelivery): it goes into the box at the next
  // 7 a.m. where the mailbox is, or at once as a special delivery. A Christmas card brings its own morning
  // (services/holidayCards): the next one, or Christmas morning.
  const mailData = { ...stored, ...(delivery || await mailDelivery.deliveryFor(stored)) };
  const primaryInsert = await supabaseAdmin
    .from('Mail')
    .insert(mailData)
    .select()
    .single();

  if (!primaryInsert.error) {
    // A piece a vacation hold keeps joins its hold's bundle (SRV-5). Not waited for: it never throws, and the hourly job
    // makes good what it missed.
    void mailDelivery.afterStored([primaryInsert.data]);
    return primaryInsert;
  }

  // Retry without the newer columns only when the database lacks one of them:
  // PostgREST PGRST204 ("Could not find the 'x' column of 'Mail' in the schema
  // cache") or Postgres 42703 (undefined_column). A NOT NULL, CHECK or foreign-key
  // violation that merely names one of these columns (Mail_attn_user_id_fk for
  // an attention user whose account is gone) must fail the send; the retry would
  // store the letter without its attention and visibility fields, so a letter
  // for one person became readable by the whole household.
  const { code = '', message = '' } = primaryInsert.error;
  const columnMissing = code === 'PGRST204' || code === '42703';
  const missingObjectColumns = columnMissing && (
    message.includes('sender_display') ||
    message.includes('sender_trust') ||
    message.includes('object_id') ||
    message.includes('content_excerpt') ||
    message.includes('first_opened_at') ||
    message.includes('last_opened_at') ||
    message.includes('total_read_time_ms') ||
    message.includes('view_count') ||
    message.includes('delivery_target_type') ||
    message.includes('delivery_target_id') ||
    message.includes('address_home_id') ||
    message.includes('attn_user_id') ||
    message.includes('attn_label') ||
    message.includes('delivery_visibility') ||
    message.includes('mail_type') ||
    message.includes('display_title') ||
    message.includes('preview_text') ||
    message.includes('primary_action') ||
    message.includes('action_required') ||
    message.includes('ack_required') ||
    message.includes('ack_status') ||
    message.includes('recipient_type') ||
    message.includes('recipient_id') ||
    message.includes('address_id') ||
    message.includes('mail_extracted') ||
    message.includes('escrow_recipient_contact') ||
    message.includes('escrow_status') ||
    message.includes('escrow_expires_at') ||
    message.includes('escrow_claim_token'));

  if (!missingObjectColumns) {
    return primaryInsert;
  }

  const fallbackData = { ...mailData };
  delete fallbackData.sender_display;
  delete fallbackData.sender_trust;
  delete fallbackData.object_id;
  delete fallbackData.content_excerpt;
  delete fallbackData.delivery_target_type;
  delete fallbackData.delivery_target_id;
  delete fallbackData.address_home_id;
  delete fallbackData.attn_user_id;
  delete fallbackData.attn_label;
  delete fallbackData.delivery_visibility;
  delete fallbackData.mail_type;
  delete fallbackData.display_title;
  delete fallbackData.preview_text;
  delete fallbackData.primary_action;
  delete fallbackData.action_required;
  delete fallbackData.ack_required;
  delete fallbackData.ack_status;
  delete fallbackData.recipient_type;
  delete fallbackData.recipient_id;
  delete fallbackData.address_id;
  delete fallbackData.mail_extracted;
  delete fallbackData.escrow_recipient_contact;
  delete fallbackData.escrow_status;
  delete fallbackData.escrow_expires_at;
  delete fallbackData.escrow_claim_token;
  delete fallbackData.escrow_claim_token_hash;

  const fallbackInsert = await supabaseAdmin
    .from('Mail')
    .insert(fallbackData)
    .select()
    .single();

  return fallbackInsert;
};

const getMailObjectPayload = (objectId) => mailObjects.readPayload(objectId);

const getMailLinksSafely = async (mailId) => {
  const { data, error } = await supabaseAdmin
    .from('MailLink')
    .select('id, mail_item_id, target_type, target_id, created_by, status, created_at, updated_at')
    .eq('mail_item_id', mailId)
    .order('created_at', { ascending: false });

  if (error) {
    const message = error.message || '';
    if (
      error.code === 'PGRST205' ||
      message.includes('relation "MailLink" does not exist') ||
      message.includes('Could not find the table')
    ) {
      return [];
    }
    logger.warn('MailLink fetch failed', { mailId, error: error.message });
    return [];
  }

  return data || [];
};

const isMissingTableError = (error, tableName) => {
  const message = (error?.message || '').toLowerCase();
  return (
    error?.code === 'PGRST205' ||
    message.includes(`relation "${String(tableName).toLowerCase()}" does not exist`) ||
    message.includes('could not find the table')
  );
};

const getMailLinkByType = async (mailId, targetType) => {
  const { data, error } = await supabaseAdmin
    .from('MailLink')
    .select('id, mail_item_id, target_type, target_id, created_by, status, created_at, updated_at')
    .eq('mail_item_id', mailId)
    .eq('target_type', targetType)
    .eq('status', 'active')
    .order('created_at', { ascending: false })
    .limit(1)
    .maybeSingle();

  if (error) {
    if (isMissingTableError(error, 'MailLink')) {
      return null;
    }
    throw error;
  }

  return data || null;
};

const upsertMailLink = async ({
  mailId,
  targetType,
  targetId,
  createdBy = 'system'
}) => {
  const payload = {
    mail_item_id: mailId,
    target_type: targetType,
    target_id: targetId,
    created_by: createdBy,
    status: 'active'
  };

  const { data, error } = await supabaseAdmin
    .from('MailLink')
    .upsert(payload, {
      onConflict: 'mail_item_id,target_type,target_id',
      ignoreDuplicates: false
    })
    .select('id, mail_item_id, target_type, target_id, created_by, status, created_at, updated_at')
    .single();

  if (error) {
    if (isMissingTableError(error, 'MailLink')) {
      return null;
    }
    throw error;
  }

  return data || null;
};

const getExtractedObject = (mail) => {
  if (!mail || typeof mail.mail_extracted !== 'object' || mail.mail_extracted === null) {
    return {};
  }
  return mail.mail_extracted;
};

const pickExtractedString = (mail, keys) => {
  const extracted = getExtractedObject(mail);
  for (const key of keys) {
    const value = extracted?.[key];
    if (typeof value === 'string' && value.trim()) {
      return value.trim();
    }
  }
  return null;
};

const pickExtractedNumber = (mail, keys) => {
  const extracted = getExtractedObject(mail);
  for (const key of keys) {
    const value = extracted?.[key];
    if (typeof value === 'number' && Number.isFinite(value)) {
      return value;
    }
    if (typeof value === 'string' && value.trim()) {
      const parsed = Number(value);
      if (Number.isFinite(parsed)) {
        return parsed;
      }
    }
  }
  return null;
};

const pickExtractedDate = (mail, keys) => {
  const value = pickExtractedString(mail, keys);
  if (!value) return null;
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) return null;
  return parsed.toISOString();
};

const createHomeBillFanoutTarget = async ({
  mail,
  homeId,
  senderId
}) => {
  // Prefer extracted amount, then fall back to payout_amount from compose flow
  const extractedAmount = pickExtractedNumber(mail, ['amount_due', 'amount', 'total', 'balance_due']);
  const amount = extractedAmount ?? (mail.payout_amount != null ? Number(mail.payout_amount) : 0);
  const billType =
    pickExtractedString(mail, ['bill_type', 'billType']) ||
    (mail.type === 'statement' ? 'statement' : 'other');
  const providerName =
    mail.sender_business_name ||
    pickExtractedString(mail, ['provider_name', 'providerName', 'payee', 'biller']);
  const currency = pickExtractedString(mail, ['currency']) || 'USD';
  const dueDate = pickExtractedDate(mail, ['due_date', 'dueDate', 'due_at', 'dueAt']);

  const { data, error } = await supabaseAdmin
    .from('HomeBill')
    .insert({
      home_id: homeId,
      bill_type: billType,
      provider_name: providerName || null,
      amount,
      currency,
      due_date: dueDate,
      details: {
        source: 'mailbox_fanout',
        sourceMailId: mail.id,
        sourceMailType: mail.type,
        sourceObjectId: mail.object_id || null,
        extracted: getExtractedObject(mail)
      },
      created_by: senderId
    })
    .select('id')
    .single();

  if (error) {
    if (isMissingTableError(error, 'HomeBill')) {
      return null;
    }
    throw error;
  }

  return data?.id || null;
};

const createHomeDocumentFanoutTarget = async ({
  mail,
  homeId,
  senderId
}) => {
  // HomeDocument_type_chk allows only HOME_DOCUMENT_TYPES; an unknown or missing
  // type is 'other' (it defaulted to 'mail_document', which failed every insert).
  const extractedDocType = pickExtractedString(mail, ['doc_type', 'docType']);
  const docType = HOME_DOCUMENT_TYPES.includes(extractedDocType) ? extractedDocType : 'other';
  const title = mail.display_title || mail.subject || 'Mailbox document';
  const mimeType = pickExtractedString(mail, ['mime_type', 'mimeType']);
  const sizeBytes = pickExtractedNumber(mail, ['size_bytes', 'sizeBytes']);

  const { data, error } = await supabaseAdmin
    .from('HomeDocument')
    .insert({
      home_id: homeId,
      doc_type: docType,
      title,
      mime_type: mimeType || null,
      size_bytes: sizeBytes,
      visibility: 'members',
      details: {
        source: 'mailbox_fanout',
        sourceMailId: mail.id,
        sourceMailType: mail.type,
        sourceObjectId: mail.object_id || null,
        attachments: Array.isArray(mail.attachments) ? mail.attachments : [],
        extracted: getExtractedObject(mail)
      },
      created_by: senderId
    })
    .select('id')
    .single();

  if (error) {
    if (isMissingTableError(error, 'HomeDocument')) {
      return null;
    }
    throw error;
  }

  return data?.id || null;
};

const createHomePackageFanoutTarget = async ({
  mail,
  homeId,
  senderId
}) => {
  const carrier = pickExtractedString(mail, ['carrier']);
  const trackingNumber = pickExtractedString(mail, ['tracking_number', 'trackingNumber']);
  const vendorName =
    mail.sender_business_name ||
    pickExtractedString(mail, ['vendor_name', 'vendorName', 'merchant']);
  const expectedAt = pickExtractedDate(mail, ['expected_at', 'expectedAt', 'delivery_date', 'deliveryDate']);

  const { data, error } = await supabaseAdmin
    .from('HomePackage')
    .insert({
      home_id: homeId,
      carrier: carrier || null,
      tracking_number: trackingNumber || null,
      vendor_name: vendorName || null,
      description: mail.display_title || mail.subject || mail.preview_text || null,
      delivery_instructions: `MAILBOX_FANOUT:${mail.id}`,
      expected_at: expectedAt,
      created_by: senderId
    })
    .select('id')
    .single();

  if (error) {
    if (isMissingTableError(error, 'HomePackage')) {
      return null;
    }
    throw error;
  }

  return data?.id || null;
};

const createHomeTaskFanoutTarget = async ({ mail, homeId, senderId }) => {
  const result = await homeRecordService.mutate({ homeId, actorId: senderId, kind: 'task', action: 'create',
    sourceMailId: mail.id, payload: { task_type: 'reminder', title: mail.display_title || mail.subject || 'Task from mail',
      description: mail.preview_text || mail.content_excerpt || null,
      due_at: pickExtractedDate(mail, ['due_date', 'dueDate', 'due_at', 'dueAt']),
      priority: mail.priority === 'urgent' ? 'urgent' : mail.priority === 'high' ? 'high' : 'medium', status: 'open' } });
  return result.record.id;
};

const autoFanoutMailTargets = async ({
  mail,
  homeId,
  senderId,
  outcomes: outcomesList,
  failed = [],
}) => {
  if (!mail || !homeId) return [];

  const rawType = String(mail.type || '').toLowerCase();
  const mailType = String(mail.mail_type || '').toLowerCase();
  const oc = Array.isArray(outcomesList) ? outcomesList : [];

  // Determine which fan-out targets to create based on type AND outcomes
  const targets = [];

  // A letter meant for one person (attn_only) creates no household record: a
  // HomeBill, HomeDocument, HomePackage or HomeTask is read by the household,
  // so the attention person keeps the letter in their mailbox instead.
  if (String(mail.delivery_visibility || '') === 'attn_only') {
    return [];
  }

  // Type-based fan-out
  if (rawType === 'bill' || rawType === 'statement' || mailType === 'bill' || oc.includes('pay_now')) {
    targets.push('bill');
  }
  if (rawType === 'package') {
    targets.push('package');
  }
  // A package letter's deliverable type is also 'packet'; its record is the
  // HomePackage, so only document letters and "save to records" add a HomeDocument.
  if (rawType === 'document' || (mailType === 'packet' && rawType !== 'package') || oc.includes('save_to_records')) {
    // Avoid duplicate if bill already covers document
    if (!targets.includes('document')) {
      targets.push('document');
    }
  }
  if (oc.includes('create_task')) {
    targets.push('task');
  }

  if (targets.length === 0) {
    return [];
  }

  const links = [];

  for (const targetType of targets) {
    // One failed target must not drop the others; the caller tells the sender
    // which ones failed instead of reporting a plain success.
    try {
      // Skip if link already exists for this target type
      const existingLink = await getMailLinkByType(mail.id, targetType);
      if (existingLink) {
        links.push(existingLink);
        continue;
      }

      let targetId = null;
      if (targetType === 'bill') {
        targetId = await createHomeBillFanoutTarget({ mail, homeId, senderId });
      } else if (targetType === 'document') {
        targetId = await createHomeDocumentFanoutTarget({ mail, homeId, senderId });
      } else if (targetType === 'package') {
        targetId = await createHomePackageFanoutTarget({ mail, homeId, senderId });
      } else if (targetType === 'task') {
        targetId = await createHomeTaskFanoutTarget({ mail, homeId, senderId });
      }

      if (!targetId) {
        failed.push(targetType);
        continue;
      }

      // A HomeTask records its letter itself (source_mail_id); MailLink has no
      // 'task' target type, so writing one failed after the task was created.
      if (targetType === 'task') {
        links.push({ target_type: 'task', target_id: targetId });
        continue;
      }

      const link = await upsertMailLink({
        mailId: mail.id,
        targetType,
        targetId,
        createdBy: 'system'
      });

      if (link) links.push(link);
    } catch (targetErr) {
      failed.push(targetType);
      logger.warn('Mailbox fanout target failed', { mailId: mail.id, homeId, targetType, error: targetErr.message });
    }
  }

  return links;
};

// ============ MAILBOX ROUTES ============

/**
 * GET /api/mailbox
 * Get user's inbox with filtering
 */
router.get('/', verifyToken, async (req, res) => {
  try {
    const userId = req.user.id;
    const { 
      type, 
      viewed, 
      archived = 'false',
      starred,
      limit = 50, 
      offset = 0,
      scope: rawScope,
      homeId: rawHomeId
    } = req.query;
    const scope = MAILBOX_SCOPES.includes(String(rawScope || '').toLowerCase())
      ? String(rawScope).toLowerCase()
      : 'personal';
    const homeId = rawHomeId ? String(rawHomeId) : null;

    if (homeId && !UUID_REGEX.test(homeId)) {
      return res.status(400).json({ error: 'Invalid homeId' });
    }

    const accessibleHomeIds = await getAccessibleHomeIds(userId);

    if (scope === 'home') {
      if (!homeId) {
        return res.status(400).json({ error: 'homeId is required when scope=home' });
      }
      if (!accessibleHomeIds.includes(homeId)) {
        // Someone who lives there but hasn't proven the address yet is told what opens it (D1).
        const homes = await mailHomesOrThrow(userId).catch(() => []);
        if (homes.some((h) => h.home_id === homeId.toLowerCase() && h.mail_access === 'needs_proof')) {
          return res.status(403).json(MAIL_HOME_NEEDS_PROOF);
        }
        return res.status(403).json({ error: "You can't open this home's mail.", code: 'MAIL_HOME_NOT_YOURS' });
      }
    }

    let query = supabaseAdmin
      .from('Mail')
      .select(`
        id,
        recipient_user_id,
        recipient_home_id,
        delivery_target_type,
        delivery_target_id,
        address_home_id,
        attn_user_id,
        attn_label,
        delivery_visibility,
        mail_type,
        display_title,
        preview_text,
        primary_action,
        action_required,
        ack_required,
        ack_status,
        recipient_type,
        recipient_id,
        address_id,
        mail_extracted,
        type,
        subject,
        content,
        sender_user_id,
        sender_entity_id,
        sender_display,
        sender_business_name,
        sender_trust,
        sender_address,
        viewed,
        viewed_at,
        archived,
        starred,
        payout_amount,
        payout_status,
        category,
        tags,
        priority,
        attachments,
        expires_at,
        created_at,
        delivered_at,
        special_delivery,
        sender:sender_user_id (
          id,
          username,
          name
        )
      `, { count: 'exact' })
      .eq('archived', archived === 'true')
      .order('delivered_at', { ascending: false })
      // Mail delivered together shares delivered_at; the id keeps the order the same on every page.
      .order('id', { ascending: false })
      .range(parseInt(offset), parseInt(offset) + parseInt(limit) - 1);

    query = applyMailboxScopeToQuery(query, {
      scope,
      userId,
      homeId,
      accessibleHomeIds
    });

    // Apply filters
    if (type) {
      query = query.eq('type', type);
    }
    if (viewed !== undefined) {
      query = query.eq('viewed', viewed === 'true');
    }
    if (starred !== undefined) {
      query = query.eq('starred', starred === 'true');
    }

    // The summary counts (direct queries; MailboxSummary view may not exist) don't depend on
    // the page, so they're read alongside it.
    const countsRead = Promise.allSettled([
      applyMailboxScopeToQuery(
        supabaseAdmin.from('Mail').select('id', { count: 'exact', head: true }).eq('archived', false),
        { scope, userId, homeId, accessibleHomeIds }
      ),
      applyMailboxScopeToQuery(
        supabaseAdmin.from('Mail').select('id', { count: 'exact', head: true }).eq('viewed', false).eq('archived', false),
        { scope, userId, homeId, accessibleHomeIds }
      ),
      applyMailboxScopeToQuery(
        supabaseAdmin.from('Mail').select('id', { count: 'exact', head: true }).eq('starred', true),
        { scope, userId, homeId, accessibleHomeIds }
      ),
    ]);
    const [{ data: mail, error, count }, counts] = await Promise.all([query, countsRead]);

    if (error) {
      logger.error('Error fetching mailbox', { error: error.message, userId });
      return res.status(500).json({ error: 'Failed to fetch mailbox' });
    }

    let summary = {
      total_mail: 0,
      unread_count: 0,
      ad_count: 0,
      unread_ad_count: 0,
      starred_count: 0,
      total_earned: 0,
      pending_earnings: 0
    };

    try {
      const [totalRes, unreadRes, starredRes] = counts;

      summary.total_mail = totalRes.status === 'fulfilled' ? (totalRes.value.count || 0) : 0;
      summary.unread_count = unreadRes.status === 'fulfilled' ? (unreadRes.value.count || 0) : 0;
      summary.starred_count = starredRes.status === 'fulfilled' ? (starredRes.value.count || 0) : 0;
    } catch (e) {
      // Non-critical, proceed with zero summary
    }

    res.json({
      mail: presentMailSenders(await nameMailSenders(mail || [], userId), userId),
      summary,
      pagination: {
        limit: parseInt(limit),
        offset: parseInt(offset),
        total: count || 0
      },
      scope,
      homeId: scope === 'home' ? homeId : null
    });

  } catch (err) {
    logger.error('Mailbox fetch error', { error: err.message, userId: req.user.id });
    res.status(500).json({ error: 'Failed to fetch mailbox' });
  }
});

// ============ PREFERENCES ROUTES ============

/**
 * GET /api/mailbox/preferences
 * Get user's mail preferences
 */
router.get('/preferences', verifyToken, async (req, res) => {
  try {
    const userId = req.user.id;
    const prefs = await getUserPreferences(userId);

    if (!prefs) {
      return res.status(500).json({ error: 'Failed to fetch preferences' });
    }

    // The saved card signature belongs to the card screens only (GET /cards).
    const { card_signature: _cardSignature, ...preferences } = prefs;
    res.json({ preferences });

  } catch (err) {
    logger.error('Preferences fetch error', { error: err.message, userId: req.user.id });
    res.status(500).json({ error: 'Failed to fetch preferences' });
  }
});

/**
 * PATCH /api/mailbox/preferences
 * Update user's mail preferences
 */
router.patch('/preferences', verifyToken, validate(updatePreferencesSchema), async (req, res) => {
  try {
    const userId = req.user.id;
    const updates = {
      ...req.body,
      updated_at: new Date().toISOString()
    };

    // Convert camelCase to snake_case
    const snakeCaseUpdates = {};
    for (const [key, value] of Object.entries(updates)) {
      const snakeKey = key.replace(/[A-Z]/g, letter => `_${letter.toLowerCase()}`);
      snakeCaseUpdates[snakeKey] = value;
    }

    const { data: prefs, error } = await supabaseAdmin
      .from('MailPreferences')
      .upsert({
        user_id: userId,
        ...snakeCaseUpdates
      })
      .select()
      .single();

    if (error) {
      logger.error('Error updating preferences', { error: error.message, userId });
      return res.status(500).json({ error: 'Failed to update preferences' });
    }

    logger.info('Preferences updated', { userId });

    const { card_signature: _cardSignature, ...preferences } = prefs || {};
    res.json({
      message: 'Preferences updated successfully',
      preferences
    });

  } catch (err) {
    logger.error('Preferences update error', { error: err.message, userId: req.user.id });
    res.status(500).json({ error: 'Failed to update preferences' });
  }
});

/**
 * GET /api/mailbox/sender-businesses
 * The businesses the signed-in user may send mail as, for compose's "Send as" picker (the list POST /send accepts).
 */
router.get('/sender-businesses', verifyToken, async (req, res) => {
  res.set('Cache-Control', 'private, no-store');
  try {
    res.json({ businesses: await listSenderBusinesses(req.user.id) });
  } catch (err) {
    logger.error('Sender businesses fetch error', { error: err.message, userId: req.user.id });
    res.status(500).json({ error: "Couldn't load the businesses you can send as." });
  }
});

/**
 * GET /api/mailbox/deleted
 * Recently deleted: letters deleted in the last MAIL_RESTORE_DAYS that the
 * caller could see (their own, and Home letters the Home rule shows them),
 * newest first, with who deleted each and until when it can be restored.
 */
router.get('/deleted', verifyToken, async (req, res) => {
  try {
    const userId = req.user.id;
    const accessibleHomeIds = await getAccessibleHomeIds(userId);
    const since = new Date(Date.now() - MAIL_RESTORE_DAYS * 24 * 60 * 60 * 1000).toISOString();
    const { data: rows, error } = await supabaseAdmin
      .from('Mail')
      .select('id, display_title, subject, preview_text, sender_business_name, sender_address, sender_user_id, sender_entity_id, sender_display, recipient_user_id, recipient_home_id, drawer, created_at, deleted_at, deleted_by')
      .not('deleted_at', 'is', null)
      .gte('deleted_at', since)
      .or(visibleMailFilter(userId, accessibleHomeIds))
      .order('deleted_at', { ascending: false })
      .limit(100);
    if (error) {
      logger.error('Error fetching deleted mail', { error: error.message, userId });
      return res.status(500).json({ error: "Couldn't load recently deleted mail." });
    }

    // Who deleted each one, by the name they show their household (a failed read names no one).
    const names = await localDisplayNames((rows || []).map((row) => row.deleted_by)).catch(() => new Map());

    res.json({
      mail: presentMailSenders(await nameMailSenders(rows || [], userId), userId).map((row) => ({
        ...row,
        deleted_by_name: names.get(String(row.deleted_by)) || null,
        deleted_by_me: row.deleted_by === userId,
        restorable_until: new Date(Date.parse(row.deleted_at) + MAIL_RESTORE_DAYS * 24 * 60 * 60 * 1000).toISOString(),
      })),
    });
  } catch (err) {
    logger.error('Deleted mail fetch error', { error: err.message, userId: req.user?.id });
    res.status(500).json({ error: "Couldn't load recently deleted mail." });
  }
});

/**
 * GET /api/mailbox/:id
 * Get single mail item
 */
/** A campaign as its business reads it: what the bank said and what staff did about a dispute is for staff (services/disputeDesk.js). */
const forAdvertiser = ({ dispute: _dispute, ...campaign }) => campaign;

/**
 * GET /api/mailbox/campaigns
 * Get user's ad campaigns. Declared before GET /:id, which used to answer this path (Mail tab, SRV-3).
 */
router.get('/campaigns', verifyToken, async (req, res) => {
  try {
    const userId = req.user.id;

    const { data: campaigns, error } = await supabaseAdmin
      .from('AdCampaign')
      .select('*')
      .eq('business_user_id', userId)
      .order('created_at', { ascending: false });

    if (error) {
      logger.error('Error fetching campaigns', { error: error.message, userId });
      return res.status(500).json({ error: "Couldn't load your campaigns. Try again in a moment.", code: 'MAIL_UNAVAILABLE' });
    }

    res.json({ campaigns: (campaigns || []).map(forAdvertiser) });

  } catch (err) {
    logger.error('Campaigns fetch error', { error: err.message, userId: req.user.id });
    res.status(500).json({ error: "Couldn't load your campaigns. Try again in a moment.", code: 'MAIL_UNAVAILABLE' });
  }
});

// ============================================================
// CHRISTMAS CARDS (launch keys holiday_cards + mailbox; services/holidayCards)
// ============================================================
// Anyone with a personal account sends one card a day, to one person they find by name or, by email, to someone not
// on Pantopus yet (the escrow path above). No proven home is needed. With digital stamps on (services/mailStamps) each
// card costs a stamp instead, and one card can go to a list of up to 20 (POST /cards/batch). Declared before GET /:id.

const CARD_ARRIVALS = [...new Set([...holidayCards.PERSON_ARRIVALS, ...holidayCards.EMAIL_ARRIVALS])];
const CARD_SIGNATURE_FIELD = Joi.object().unknown(true).allow(null);
// A photo card's front (the card round, Wave 4): its frame, its decorated style (photo styles; the frame is then the
// server's own) and the sender's line under the photo. Only its shape is checked here; checkCardSender checks the rest
// (holidayCards.cleanFront). Read only with the photo card's design.
const CARD_FRONT_FIELD = Joi.object({ frame: Joi.string().max(40), style: Joi.string().allow('', null).max(40),
  caption: Joi.string().allow('', null).max(400) }).allow(null);
const CARD_MEDIA_FIELDS = {
  photo: Joi.string().uuid().allow(null),
  photo_alt: Joi.string().allow('', null).max(800),
  voice: Joi.string().uuid().allow(null),
  // A Live Photo's moving part (kind `live` from POST /cards/media), beside `photo`.
  photo_live: Joi.string().uuid().allow(null),
};
const sendCardSchema = Joi.object({
  use_stamp: Joi.boolean(),
  design: Joi.string().max(64).required(),
  message: Joi.string().allow('').max(4000).required(),
  arrival: Joi.string().valid(...CARD_ARRIVALS).required(),
  to: Joi.object({
    user_id: Joi.string().uuid(),
    email: Joi.string().email().max(320),
    link: Joi.boolean().valid(true),
    // The name on a link's envelope ("Mom"; the card round, cardImprovementsOn): optional, read only with `link`,
    // checked by checkCard (holidayCards.cleanToName, 40 letters). Ignored while the round is off.
    name: Joi.string().allow('', null).max(400),
  }).xor('user_id', 'email', 'link').required(),
  // One per card draft, sent again with every retry of it: a repeat of the send answers with the card it stored
  // (services/holidayCards requestRowId). Apps from before it send none and are answered as before.
  request_id: Joi.string().uuid(),
  // The sender's signature beside FROM (launch key card_table): { w: 400, h: 100, strokes }. Only its shape is checked
  // here, so a refused one is never echoed or logged; checkCardSender checks the strokes (holidayCards.cleanSignature).
  signature: CARD_SIGNATURE_FIELD,
  // The card's own photo and voice (launch key holiday_card_memories): file ids from POST /cards/media, and the photo's
  // description for screen readers. A card with them always carries its request ID, which ties them to the card.
  ...CARD_MEDIA_FIELDS,
  // "Let it travel" (launch key card_travel): the card starts a journey. While the key is off it's an ordinary card.
  travel: Joi.boolean(),
  front: CARD_FRONT_FIELD,
}).with('photo', 'request_id').with('voice', 'request_id').with('photo_live', 'request_id');

// A list (POST /cards/batch and its look): the same picture, note and choice of arrival for up to 20 people or
// addresses, each with a request ID of its own. No links: a link is one card for whoever opens it.
const CARD_LIST_MAX = 20;
const sameCardRecipient = (a, b) => (a.to.user_id ? a.to.user_id === b.to.user_id
  : Boolean(b.to.email) && normalizeEscrowContact(a.to.email) === normalizeEscrowContact(b.to.email));
const cardListSchema = Joi.object({
  use_stamp: Joi.boolean().valid(true).required(),
  design: Joi.string().max(64).required(),
  message: Joi.string().allow('').max(4000).required(),
  // One choice for the whole list; each card reads it in its own words (listArrival).
  arrival: Joi.string().valid(...CARD_ARRIVALS).required(),
  // Apps that word every email choice (GET /cards arrivals.email_all) send true: each address keeps the list's choice,
  // its email going at the sender's 7 a.m. or on Christmas morning. Older apps' lists read it as before (listArrival).
  emails_keep_arrival: Joi.boolean(),
  recipients: Joi.array().items(Joi.object({
    // An address is checked with its own card (checkCardList), so one mistyped address doesn't refuse the list.
    to: Joi.object({ user_id: Joi.string().uuid(), email: Joi.string().trim().max(320) }).xor('user_id', 'email').required(),
    request_id: Joi.string().uuid().required(),
  })).min(1).max(CARD_LIST_MAX).unique(sameCardRecipient).unique('request_id').required(),
  // One signature for the whole list, as one note (sendCardSchema).
  signature: CARD_SIGNATURE_FIELD,
  // A photo, its Live Photo clip and a voice greeting go on every card of the list while the card round is on
  // (cardImprovementsOn; one private file, tied to each card). Off, they are accepted only to be refused clearly
  // (CARD_MEDIA_ONE_PERSON): a photo or voice goes on a card to one person.
  ...CARD_MEDIA_FIELDS,
  // "Let it travel" (card_travel): each card of the list starts a journey of its own.
  travel: Joi.boolean(),
  front: CARD_FRONT_FIELD,
});

const cardsOn = () => areLaunchFeaturesEnabled(['mailbox', 'holiday_cards']);
const cardTableOn = () => areLaunchFeaturesEnabled(['mailbox', 'holiday_cards', 'card_table']);
// "Pick a card" and pantopus.com/cards as shelves (launch key card_shelves, server only): the two list answers say so
// with `shelves: true`, and the apps and the website draw the shelves only then.
const cardShelvesOn = () => areLaunchFeaturesEnabled(['mailbox', 'holiday_cards', 'card_shelves']);
// "Help me write it" on the write step (POST /api/ai/draft/card-note): its launch key, and a Claude key to call with.
const cardNoteHelpOn = () => areLaunchFeaturesEnabled(['mailbox', 'holiday_cards', 'card_note_help'])
  && Boolean(process.env.ANTHROPIC_API_KEY);
// Sharing a card as a video of it arriving (launch key card_share_video): one film per picture, in public storage.
const cardShareVideoOn = () => areLaunchFeaturesEnabled(['mailbox', 'holiday_cards', 'card_table', 'card_share_video']);
const sendCardsOff = (res) => res.status(404).json({ error: 'Not found' });
// A send's answer as { status, body }, so one card's send and each card on a list answer alike; `reply` sends it.
const reply = (res, answer) => res.status(answer.status).json(answer.body);
const cardUnavailable = () =>
  ({ status: 503, body: { error: 'Couldn’t send your card just now. Try again in a moment.', code: 'CARD_UNAVAILABLE' } });
const sendCardUnavailable = (res) => reply(res, cardUnavailable());

// The cards this person sent since the start of this day where they live (today unless `now` says otherwise), newest
// first. A card taken back doesn't count: one to a person is gone or withdrawn, one by email is withdrawn.
async function cardsSentToday(senderId, timeZone, now = new Date()) {
  const { data, error } = await supabaseAdmin.from('Mail')
    .select('id, created_at, delivered_at, escrow_status, object_id, mail_extracted')
    .eq('sender_user_id', senderId)
    .contains('tags', [holidayCards.CARD_TAG])
    .gte('created_at', holidayCards.dayStart(timeZone, now).toISOString())
    .or('escrow_status.is.null,escrow_status.neq.withdrawn')
    .order('created_at', { ascending: false })
    .order('id', { ascending: false });
  if (error) throw new Error(error.message);
  // A card passed on (card_travel) and one by link that took no stamp (goesFreeByLink) are never the day's card.
  return (data || []).filter((row) => !row.mail_extracted?.card?.travel?.parent && !row.mail_extracted?.card?.free_link);
}

// A card's stored note, removed with the card when it is taken back (or loses a same-day race). Best effort: the copy
// is private and nothing links to it once the card is gone. Its file goes only with its row: the database keeps the
// row of a note a stored card still points to, and with it the file.
async function removeCardObject(objectId) {
  if (!objectId) return;
  try {
    const { data: removed, error } = await supabaseAdmin.from('MailObject').delete().eq('id', objectId)
      .select('id, bucket_name, object_key');
    if (error) throw new Error(error.message);
    const [row] = removed || [];
    if (row?.bucket_name && row?.object_key) await mailObjects.remove(row);
  } catch (err) {
    logger.warn('Card copy not removed', { objectId, error: err.message });
  }
}

// ---- One card per send (request IDs) and one card a day ----
// A send with a request ID stores its card under an id made from the sender and that ID, so however the send is
// repeated (a double tap, a lost answer retried, Android's own resend) the database refuses a second card. A card is
// answered as sent only once settleCard has decided it is the day's card; every repeat answers from what is stored.

// recipient_user_id and sender_display: who a right-away card's notice goes to and names (announceRightAwayCard).
const CARD_REQUEST_SELECT = 'id, sender_user_id, recipient_user_id, sender_display, created_at, delivered_at, escrow_status, escrow_expires_at, object_id, mail_extracted';
const cardNote = (message) => String(message || '').replace(/\r\n?/g, '\n').trim();
// A send for the photo card (holidayCards.PHOTO_CARD), which is one only while the card round is on: its front as
// asked, { front } or { refusal } (holidayCards.cleanFront). { front: null } for every other card.
// The year-round photo card (holidayCards.EVERYDAY_PHOTO_CARD) is one only while CARD_EVERYDAY is on as well; it has
// the three plain frames alone, so a `style` is refused for it.
const isPhotoCardSend = (body) => cardImprovementsOn() && holidayCards.isPhotoCardDesign(body.design)
  && (!holidayCards.isEverydayPhotoDesign(body.design) || cardEverydayOn());
const photoCardFront = (body) => (isPhotoCardSend(body)
  ? holidayCards.cleanFront(body.front, { plain: holidayCards.isEverydayPhotoDesign(body.design) }) : { front: null });

// The name a send asks to have on its link's envelope: { name } ('' for none, for a card that isn't by link, and
// while the card round is off), or { refusal } when it is too long (holidayCards.cleanToName).
const linkEnvelopeName = (to) => (cardImprovementsOn() && to?.link === true ? holidayCards.cleanToName(to.name) : { name: '' });
const cardRequestDigest = (body) => holidayCards.requestDigest({
  design: String(body.design), message: cardNote(body.message), arrival: body.arrival,
  // A retry of a signed card must sign the same; a refused signature digests as none (the send refuses it anyway).
  signature: holidayCards.cleanSignature(body.signature).signature || null,
  toUserId: body.to.user_id || null,
  // A card by link adds to the digest only here, so a person's and an email's stay what they were.
  toEmail: body.to.user_id ? null : (body.to.link ? 'link' : normalizeEscrowContact(body.to.email)),
  // The card's own photo and voice (holiday_card_memories); none leaves the digest as it was.
  media: cardMedia.digestMedia(body),
  // A card that travels (card_travel); one that doesn't keeps the digest it always had.
  travel: body.travel === true && cardTravel.travelOn(),
  // The name on a link's envelope (the card round); a card without one keeps the digest it always had.
  toName: linkEnvelopeName(body.to).name || null,
  // A photo card's frame and line (the card round); every other card keeps the digest it always had.
  front: photoCardFront(body).front || null,
});
// A card by link's own link. Throws when the server has no secret to make it with (nothing is stored then).
const cardLinkOf = (mailId) => {
  const token = holidayCards.cardLinkToken(mailId);
  if (!token) throw new Error('no card link secret');
  return { token, link: escrowClaimLink(mailId, token) };
};
// What a send answers: the card, and by link its link.
const cardAnswer = (mail, now) => ({ card: holidayCards.sentSummary(mail, now),
  ...(holidayCards.isByLink(mail) ? { link: cardLinkOf(mail.id).link } : {}) });
const cardRequestOf = (mail) => mail?.mail_extracted?.card?.request || null;
const cardTakenBack = (mail) => ({ status: 409, body: {
  error: mail?.mail_extracted?.card?.withdrawn?.reason === 'blocked' ? 'This card wasn’t sent.' : 'You took this card back.',
  code: 'CARD_TAKEN_BACK' } });
const cardRequestSent = (mail, now) => ({ status: 409, body: {
  error: 'You’ve already sent this card.', code: 'CARD_REQUEST_SENT', card: holidayCards.sentSummary(mail, now) } });
const cardDailyLimit = () =>
  ({ status: 429, body: { error: 'You’ve sent today’s card. You can send another tomorrow.', code: 'CARD_DAILY_LIMIT' } });
// With digital stamps: the database's limit (mail_stamp_card_accounting), also told on a list's look.
const STAMP_DAILY_LIMIT_WORDS = 'You can send up to 50 cards in 24 hours. Please try again later.';

// The card a send with this request ID stored, or null. Throws on a read failure.
async function cardOfRequest(rowId, senderId) {
  const { data, error } = await supabaseAdmin.from('Mail').select(CARD_REQUEST_SELECT)
    .eq('id', rowId).eq('sender_user_id', senderId).maybeSingle();
  if (error) throw new Error(error.message);
  return data || null;
}

/**
 * One card a day, decided once a card is stored: the first card of its day stays (by when it was stored, then id), and
 * a later one, from another draft sent at the same time, goes. Every write is conditional and the answer is what it
 * left, so two copies of one send never get different answers. { outcome: 'sent', mail } for the day's card (marked
 * settled when it carries a request ID), 'gone' when it lost, 'taken_back' when it was taken back meanwhile. Throws when
 * it can't decide (a read or a write failed); a card with a request ID is then left for a retry to settle.
 */
async function settleCard(mail, senderZone) {
  // A card with a stamp is the database's to count, and a passed-on card (card_travel) or a free one by link
  // (goesFreeByLink) takes none: none of them is the day's card.
  if (mail.mail_extracted?.card?.postage_v1 || mail.mail_extracted?.card?.travel?.parent || mail.mail_extracted?.card?.free_link) return { outcome: mail.escrow_status === 'withdrawn' ? 'taken_back' : 'sent', mail };
  const request = cardRequestOf(mail);
  const day = await cardsSentToday(mail.sender_user_id, senderZone, new Date(mail.created_at));
  if (day[day.length - 1]?.id === mail.id) {
    if (!request || request.settled_at) return { outcome: 'sent', mail };
    const extracted = { ...mail.mail_extracted,
      card: { ...mail.mail_extracted.card, request: { ...request, settled_at: new Date().toISOString() } } };
    const { data: settled, error } = await supabaseAdmin.from('Mail').update({ mail_extracted: extracted })
      .eq('id', mail.id).or('escrow_status.is.null,escrow_status.neq.withdrawn')
      .select(CARD_REQUEST_SELECT);
    if (error) throw new Error(error.message);
    if (settled?.length) return { outcome: 'sent', mail: settled[0] };
  } else {
    // A card another copy of this send already settled stays; only an undecided one goes.
    let later = supabaseAdmin.from('Mail').delete().eq('id', mail.id).or('escrow_status.is.null,escrow_status.neq.withdrawn');
    if (request) later = later.is('mail_extracted->card->request->>settled_at', null);
    const { data: removed, error } = await later.select('id');
    if (error) throw new Error(error.message);
    if (removed?.length) {
      await removeCardObject(mail.object_id);
      return { outcome: 'gone' };
    }
  }
  // Someone else's write came first: answer from what it left.
  const stored = await cardOfRequest(mail.id, mail.sender_user_id);
  if (!stored) return { outcome: 'gone' };
  if (stored.escrow_status === 'withdrawn') return { outcome: 'taken_back', mail: stored };
  if (cardRequestOf(stored)?.settled_at) return { outcome: 'sent', mail: stored };
  throw new Error('card not settled');
}

// What became of the card a request ID already stored: taken back (it never sends again), sent, or gone (it lost the
// day's card to another draft, so the send may be tried again).
async function requestOutcome(mail) {
  if (mail.escrow_status === 'withdrawn') return { outcome: 'taken_back', mail };
  if (cardRequestOf(mail)?.settled_at) return { outcome: 'sent', mail };
  const zone = (await mailDelivery.personTimeZone(mail.sender_user_id)) || mailDelivery.FALLBACK_TIME_ZONE;
  return settleCard(mail, zone);
}

// What a repeat of a send answers from the card its request ID stored ({ status, body }): that card (200), or 409 once
// it was taken back or when the content changed. Null when it lost the day's card to another draft: the send goes on.
async function repeatAnswer(earlier, digest, now) {
  const { outcome, mail: stored } = await requestOutcome(earlier);
  if (outcome === 'taken_back') return cardTakenBack(stored);
  if (outcome !== 'sent') return null;
  return cardRequestOf(stored).digest === digest ? { status: 200, body: cardAnswer(stored, now) } : cardRequestSent(stored, now);
}

// Why a card can't go to this person, or null when it can: not to oneself, no block either way, and only someone the
// card's search shows the sender (a connection, or a person their name search finds). { status, body } to answer with.
async function personRefusal(senderId, toUserId) {
  if (String(toUserId) === String(senderId)) {
    return { status: 400, body: { error: 'Send your card to someone else.', code: 'CARD_TO_SELF' } };
  }
  try {
    if (await isBlocked(senderId, toUserId)) {
      return { status: 403, body: { error: 'You can’t send a card to this person.', code: 'MAIL_RECIPIENT_BLOCKED' } };
    }
  } catch (blockErr) {
    if (blockErr.code !== 'BLOCK_CHECK_UNAVAILABLE') throw blockErr;
    return { status: 503, body: { error: blockErr.message, code: blockErr.code } };
  }
  if (!(await personFindableBy(senderId, toUserId))) {
    return { status: 404, body: { error: 'We couldn’t find that person. Search for them again.', code: 'MAIL_RECIPIENT_NOT_FOUND' } };
  }
  return null;
}

const refuseCard = (status, error, code) => ({ refusal: { status, body: { error, code } } });

// A card's own photo or voice greeting goes only on a card sent with a bought stamp (founder, 2026-11-11; migration
// 20261111090000_card_media_bought_stamp). Without one left, the apps open the stamp books, as for no stamps at all.
// While the card round is on (cardImprovementsOn) a person's first cards with one are free (founder, 2026-11-28: two;
// featureFlags cardMediaFreeLimit): such a card takes a stamp like a card without them, free ones first, and the ones
// after it spend a bought stamp as before (migration 20261128120000_card_media_free_allowance).
const MEDIA_NEEDS_STAMP_WORDS = 'Free stamps send your card and note. A photo or voice greeting needs a bought stamp.';
const cardMediaNeedsStamp = (words = MEDIA_NEEDS_STAMP_WORDS, more = null) =>
  ({ refusal: { status: 402, body: { error: words, code: 'CARD_MEDIA_NEEDS_STAMP', ...(more || {}) } } });
// The same refusal once the free ones are used (`limit` of them; none while they are off), for one card or, on a list,
// for `cards` of which `free` can still go free and `paid` need a bought stamp. By link only a voice needs one.
function mediaNeedsStampWords({ limit = 0, cards = 1, free = 0, paid = 1, byLink = false } = {}) {
  if (byLink) return 'A voice greeting needs a bought stamp. Without it, your card by link is free.';
  if (limit <= 0) return MEDIA_NEEDS_STAMP_WORDS;
  const freeOnes = `${limit} free photo or voice ${limit === 1 ? 'card' : 'cards'}`;
  if (cards <= 1) return `You’ve used your ${freeOnes}. Adding more uses a bought stamp.`;
  const stamps = `${paid} bought ${paid === 1 ? 'stamp' : 'stamps'}`;
  return free > 0
    ? `Your first ${limit === 1 ? 'photo or voice card is' : `${limit} photo or voice cards are`} free. These ${cards} cards need ${stamps}.`
    : `You’ve used your ${freeOnes}. These ${cards} cards need ${stamps}.`;
}

/**
 * How many of this person's free photo or voice cards are taken: their cards stored on one (mail_extracted.card.
 * media_free), whoever has them now and whether or not that person deleted theirs. Only a card taken back or one whose
 * invitation ran out gives its place back, like its stamp. The database counts the same rows, under the sender's stamp
 * lock, as it stores a card (mail_stamp_card_accounting), and its answer is the one that decides. Throws when unreadable.
 */
async function freeMediaCardsUsed(senderId) {
  const { count, error } = await supabaseAdmin.from('Mail').select('id', { count: 'exact', head: true })
    .eq('sender_user_id', senderId)
    .contains('tags', [holidayCards.CARD_TAG])
    .eq('mail_extracted->card->>media_free', 'true')
    .or('escrow_status.is.null,escrow_status.not.in.(withdrawn,expired)');
  if (error) throw new Error(error.message);
  return Number(count) || 0;
}

/**
 * How many letters this person sent in the last 24 hours, to anybody. Christmas cards are letters too, with a limit of
 * their own (mail_stamp_card_accounting), so they don't count here. Throws when unreadable.
 */
async function lettersInLastDay(senderId) {
  const { count, error } = await supabaseAdmin.from('Mail').select('id', { count: 'exact', head: true })
    .eq('sender_user_id', senderId)
    .eq('type', 'letter')
    .not('tags', 'cs', `{${holidayCards.CARD_TAG}}`)
    .gt('created_at', new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString());
  if (error) throw new Error(error.message);
  return Number(count) || 0;
}
// The same number as cards (founder, 2026-12-25: "the same as for cards").
const LETTERS_PER_DAY = mailStamps.CARDS_PER_DAY;
const letterDailyLimit = (res) => res.status(429).json({
  error: `You can send up to ${LETTERS_PER_DAY} letters in 24 hours. Please try again later.`, code: 'LETTER_DAILY_LIMIT' });

/**
 * This person's free photo or voice cards now: { limit, remaining }, or null while there are none to have (the card
 * round or CARD_MEDIA_FREE is off, or digital stamps aren't on for them: such a card always takes a stamp).
 */
async function freeMediaAllowance(senderId) {
  const limit = mailStamps.enabled(senderId) ? cardMediaFreeLimit() : 0;
  if (limit <= 0) return null;
  return { limit, remaining: Math.max(0, limit - await freeMediaCardsUsed(senderId)) };
}

/**
 * A card its sender hands on themselves: by link, with no voice on it (founder, December 23, 2026: "Yes, links free").
 * It takes no stamp, not even a free one, and its sender's own photo on it needs none: a visitor with no account makes
 * the same card for nothing. A stamp pays for what Pantopus delivers (to a mailbox, by email, to a list) and for a
 * voice. It is stored with `free_link` in place of the postage mark, so the database takes no stamp for it. Only while
 * digital stamps are on: without them a card by link is the day's card, as it always was.
 */
const goesFreeByLink = (senderId, to, media) => to?.link === true && !media?.voice && mailStamps.enabled(senderId);

/**
 * The cards by link that took no stamp, made by this person in the last 24 hours, taken back or not. The database's
 * limit counts stamps (mail_stamp_card_accounting), so these are held to the same number here. Throws when unreadable.
 */
async function freeLinksInLastDay(senderId, now) {
  const { count, error } = await supabaseAdmin.from('Mail').select('id', { count: 'exact', head: true })
    .eq('sender_user_id', senderId)
    .contains('tags', [holidayCards.CARD_TAG])
    .eq('mail_extracted->card->>free_link', 'true')
    .gt('created_at', new Date(now.getTime() - 24 * 60 * 60 * 1000).toISOString());
  if (error) throw new Error(error.message);
  return Number(count) || 0;
}

/** The bought stamps a person has left now: none while stamp books aren't on for them. Throws when unreadable. */
async function boughtStampsLeft(senderId) {
  if (!mailStamps.enabled(senderId)) return 0;
  const { paid_remaining: paid } = await mailStamps.balance(senderId);
  return Math.max(0, Number(paid) || 0);
}

/**
 * What GET /cards tells the apps about the bought stamp a photo or voice needs (media.bought_stamp): how many they have
 * left (null when it can't be read just now) and what the apps do: 'ready' (add them; the card spends a bought stamp),
 * 'buy' (none left: the line, and tapping opens the stamp books) or 'unavailable' (none left and none can be bought:
 * stamp books aren't on for them, or sales are over; photo and voice aren't offered).
 */
async function boughtStampControls(senderId, postage, stamps) {
  if (!postage) return { required: true, remaining: 0, state: 'unavailable' };
  const remaining = stamps ? Math.max(0, Number(stamps.paid_remaining) || 0) : null;
  if (remaining && remaining > 0) return { required: true, remaining, state: 'ready' };
  const onSale = await mailStamps.salesOpen(senderId).catch(() => false);
  return { required: true, remaining, state: onSale ? 'buy' : 'unavailable' };
}

/**
 * Every check a card goes through before it's sent, in this order: the design, the note, a personal account, the season,
 * one card a day, the person (or the address) and when it can arrive by their clock, and the email limits. POST /cards
 * and its look (POST /cards/preview) both ask it, so the look never passes a card the send would refuse. Answers
 * { refusal: { status, body } }, or what the send stores: the card, the trimmed note, when it's delivered, the name it
 * carries (`senderDisplay`), the zone its day is told by (`zone`: theirs, or the sender's by email) and, by email, when
 * it stops waiting. A list asks its two halves itself (checkCardList): the sender's once, then each card's.
 */
async function checkCard(senderId, body, now) {
  if (body.to.link === true && !cardTableOn()) {
    return refuseCard(400, 'Sending a card by link isn’t open yet. Send it to a name or an email.', 'CARD_LINK_OFF');
  }
  if (linkEnvelopeName(body.to).refusal) {
    return refuseCard(400, `Keep the name on the envelope to ${holidayCards.TO_NAME_LIMIT} letters.`, 'CARD_TO_NAME_TOO_LONG');
  }
  const from = await checkCardSender(senderId, body, now);
  if (from.refusal) return from;
  const ownRowId = body.request_id ? holidayCards.requestRowId(senderId, String(body.request_id).toLowerCase()) : null;
  return checkCardRecipient(senderId, body, now, from, { ownRowId });
}

// The checks of the card itself and of who sends it: the design, the note, a personal account, the season and one card
// a day. Answers { refusal }, or { design, message, sender, senderZone, signature } for checkCardRecipient.
async function checkCardSender(senderId, body, now, { listRowIds = null } = {}) {
  const refuse = refuseCard;
  // The photo card is a design only while the card round is on; off, it is unknown like any other id.
  const photoCard = isPhotoCardSend(body);
  // A thank-you card (the card round, Wave 5) is a design only while the round is on; whether its days have come is
  // told by the sender's clock, below, where the season is.
  const thankYou = cardImprovementsOn() && holidayCards.isThankYouDesign(body.design);
  // A retired picture (holidayCards RETIRED_NUMBERS) is no card to send any more, as an unknown id isn't.
  const everydayPhoto = photoCard && holidayCards.isEverydayPhotoDesign(body.design);
  const design = photoCard ? holidayCards.designOf(body.design)
    : thankYou ? holidayCards.designOf(body.design) : holidayCards.pickableDesign(body.design);
  if (!design) return refuse(400, 'Pick one of the Christmas cards.', 'CARD_DESIGN_UNKNOWN');
  // The year-round photo card: before January 1, 2027 where the sender lives it is no design yet, so it is refused as
  // one before anything else about it is said. It has no end.
  if (everydayPhoto && !holidayCards.everydayPhotoOpen((await mailDelivery.personTimeZone(senderId)) || mailDelivery.FALLBACK_TIME_ZONE, now)) {
    return refuse(400, 'Pick one of the Christmas cards.', 'CARD_DESIGN_UNKNOWN');
  }
  if (thankYou && body.travel === true) {
    return refuse(400, 'A thank-you card doesn’t travel. Turn that off to send it.', 'CARD_THANK_YOU_NO_TRAVEL');
  }
  // A photo card: its photo is the front, in one of three frames, with a line of the sender's own. It takes a still
  // photo, never travels, and nothing else has a front of its own.
  let front = null;
  if (photoCard) {
    if (!body.photo) return refuse(400, 'Add the photo for your photo card.', 'CARD_FRONT_NEEDS_PHOTO');
    if (body.photo_live) return refuse(400, 'A photo card takes a still photo. Choose the photo without its Live Photo.', 'CARD_FRONT_NO_LIVE');
    if (body.travel === true) return refuse(400, 'A photo card doesn’t travel. Turn that off to send it.', 'CARD_FRONT_NO_TRAVEL');
    const asked = photoCardFront(body);
    if (asked.refusal === 'CARD_FRONT_CAPTION_TOO_LONG') {
      return refuse(400, `Keep the line under your photo to ${holidayCards.photoCardControls().caption_limit} letters.`, asked.refusal);
    }
    // An unknown frame or style (CARD_FRONT_FRAME_UNKNOWN, CARD_FRONT_STYLE_UNKNOWN).
    if (asked.refusal) return refuse(400, everydayPhoto ? 'Choose one of the frames for your photo card.' : 'Choose a style for your photo card.', asked.refusal);
    front = asked.front;
  } else if (cardImprovementsOn() && body.front) {
    return refuse(400, 'Only a photo card has a front of its own. Make a photo card, or pick this card again.', 'CARD_FRONT_NOT_PHOTO_CARD');
  }
  const message = cardNote(body.message);
  if (!message) return refuse(400, 'Write a few words on the back of the card.', 'CARD_MESSAGE_EMPTY');
  if ([...message].length > holidayCards.MESSAGE_LIMIT) {
    return refuse(400, `Keep the note to ${holidayCards.MESSAGE_LIMIT} letters.`, 'CARD_MESSAGE_TOO_LONG');
  }
  // The signature beside FROM rides the card table (launch key card_table); without it a card keeps the typed name.
  const signed = cardTableOn() ? holidayCards.cleanSignature(body.signature) : { signature: null };
  if (signed.refusal === 'CARD_SIGNATURE_TOO_LONG') {
    return refuse(400, 'Sign a little more simply, or leave your name typed.', signed.refusal);
  }
  if (signed.refusal) return refuse(400, 'Your signature didn’t come through. Sign again, or leave your name typed.', signed.refusal);
  // The card's own photo and voice (launch key holiday_card_memories): the sender's own uploads, within their 72 hours
  // and not on another card. A send that has them while the key is off is refused, never sent without them.
  let media = { media: null, files: [] };
  try {
    media = await cardMedia.checkRefs(senderId, body, {
      rowId: body.request_id ? holidayCards.requestRowId(senderId, body.request_id) : null,
      // On a list (the card round), every card of it: the file may already be on some of them (holidayCardMedia).
      ...(listRowIds ? { listRowIds } : {}), now });
  } catch (mediaErr) {
    if (mediaErr.refusal) return refuse(mediaErr.status, mediaErr.message, mediaErr.code);
    throw mediaErr;
  }
  // A photo card's photo was cropped on the device to one of the card's shapes; one that wasn't is refused.
  if (photoCard && !holidayCards.photoCardShape(media.media?.photo?.width, media.media?.photo?.height)) {
    return refuse(400, 'Crop the photo again: it doesn’t fit the card.', 'CARD_FRONT_SHAPE');
  }
  // ...and they go only on a card sent with a bought stamp, so one must be left (Look it over and every send ask again).
  // The database decides once more as it stores the card, so a send racing another can't spend a free one on it.
  // While the card round is on, the first cards with them are free (freeMediaAllowance): one card needs a bought stamp
  // only once those are used; a list counts its own cards against both (POST /cards/batch).
  // A photo on a card by link needs no stamp at all (goesFreeByLink); a voice does.
  const byLink = body.to?.link === true;
  const freeLink = goesFreeByLink(senderId, body.to, media.media);
  let freeMedia = null;
  if (media.media && !freeLink && cardImprovementsOn()) {
    freeMedia = await freeMediaAllowance(senderId);
    if (!listRowIds && !(freeMedia?.remaining > 0) && (await boughtStampsLeft(senderId)) < 1) {
      return cardMediaNeedsStamp(mediaNeedsStampWords({ limit: freeMedia?.limit || 0, byLink }));
    }
  } else if (media.media && !freeLink && (await boughtStampsLeft(senderId)) < 1) return cardMediaNeedsStamp();

  // A person sends Christmas cards; a business account doesn't.
  const { data: sender, error: senderError } = await supabaseAdmin.from('User')
    .select('id, email, account_type').eq('id', senderId).maybeSingle();
  if (senderError) throw new Error(senderError.message);
  if (!sender || sender.account_type === 'business') {
    return refuse(403, `${thankYou ? 'Thank-you cards' : everydayPhoto ? 'Photo cards' : 'Christmas cards'} are sent from a personal account.`, 'CARD_SENDER_NOT_PERSON');
  }

  const senderZone = (await mailDelivery.personTimeZone(senderId)) || mailDelivery.FALLBACK_TIME_ZONE;
  if (thankYou) {
    // Its collection's days, where the sender lives: before them (or while the collection isn't there at all) it is
    // no design yet; after them, thank-you cards are over. Christmas cards closing doesn't close these.
    const days = holidayCards.thankYouSendable(design.id, senderZone, now);
    if (days === 'unknown') return refuse(400, 'Pick one of the Christmas cards.', 'CARD_DESIGN_UNKNOWN');
    if (days !== 'open') return refuse(410, 'Thank-you cards are done for this season.', 'CARDS_CLOSED');
  } else if (everydayPhoto) {
    // The year-round photo card's day was checked above, and it has no end: Christmas cards closing doesn't close it.
  } else if (!holidayCards.seasonOpen(senderZone, now)) return refuse(410, 'Christmas cards are done for this year.', 'CARDS_CLOSED');
  if (!mailStamps.enabled(senderId) && (await cardsSentToday(senderId, senderZone, now)).length) {
    return refuse(429, 'You’ve sent today’s card. You can send another tomorrow.', 'CARD_DAILY_LIMIT');
  }
  if (freeLink && (await freeLinksInLastDay(senderId, now)) >= mailStamps.CARDS_PER_DAY) {
    return refuse(429, STAMP_DAILY_LIMIT_WORDS, 'STAMP_DAILY_LIMIT');
  }
  // "Let it travel" (card_travel): the journey starts in the sender's town, its first postmark. Asked once (D4).
  let travelFrom = null;
  if (body.travel === true && cardTravel.travelOn()) {
    const town = await cardTravel.travelTown(senderId);
    if (!town) return refuse(409, 'Where does it start? Choose your town first.', 'CARD_TRAVEL_NEEDS_TOWN');
    travelFrom = cardTravel.stopOf(town, mailDelivery.localDate(now, senderZone));
  }
  return { design, message, sender, senderZone, signature: signed.signature, media: media.media, mediaFiles: media.files,
    ...(freeMedia ? { freeMedia } : {}),
    ...(freeLink ? { freeLink } : {}),
    ...(front ? { front } : {}),
    ...(travelFrom ? { travelFrom } : {}) };
}

// Whether this sender already has a card on its way to this person for the same morning (the same delivery time). A
// card taken back doesn't count (it has no recipient any more). `ownRowId` is the row this send's own request ID
// stores: a second copy of the same send must find that card as its own, not be refused by it. The database decides
// the same rule again as it stores the card (admit_one_card_per_morning), for sends that arrive at once.
async function cardForSameMorning(senderId, toUserId, deliveredAt, ownRowId = null) {
  let query = supabaseAdmin.from('Mail').select('id')
    .eq('sender_user_id', senderId).eq('recipient_user_id', toUserId)
    .contains('tags', [holidayCards.CARD_TAG]).eq('delivered_at', deliveredAt).is('deleted_at', null);
  if (ownRowId) query = query.neq('id', ownRowId);
  const { data, error } = await query.limit(1);
  if (error) throw new Error(error.message);
  return Boolean(data?.length);
}
const cardSameMorning = (name, arrival) => refuseCard(429, arrival === 'christmas_morning'
  ? `You’ve already sent ${name || 'this person'} a card for Christmas morning. Choose another arrival for this one.`
  : `You’ve already sent ${name || 'this person'} a card for that morning. You can send another after 7 a.m. where they live.`,
'CARD_SAME_MORNING');

// Right away (the card round): one such card from a sender to the same person in a day where that person lives. The
// card carries that day (mail_extracted.card.instant_day, the server's alone), whoever has it now and whether or not
// they deleted it. `ownRowId` as in cardForSameMorning. The database decides the same rule again as it stores the
// card (admit_one_card_per_morning, migration 20261128130000), for sends that arrive at once.
async function cardRightAwayThatDay(senderId, toUserId, day, ownRowId = null) {
  let query = supabaseAdmin.from('Mail').select('id')
    .eq('sender_user_id', senderId).eq('recipient_user_id', toUserId)
    .contains('tags', [holidayCards.CARD_TAG]).eq('mail_extracted->card->>instant_day', day);
  if (ownRowId) query = query.neq('id', ownRowId);
  const { data, error } = await query.limit(1);
  if (error) throw new Error(error.message);
  return Boolean(data?.length);
}
const cardSameDay = (name) => refuseCard(429,
  `You’ve already sent ${name || 'this person'} a card right away today. This one can go with their morning mail.`, 'CARD_SAME_DAY');

// What checkCardSender found of the sender's free photo or voice cards, carried to storeCard (absent: none to have),
const freeMediaOf = (from) => ({ ...(from.freeMedia ? { freeMedia: from.freeMedia } : {}),
  // ...whether it takes no stamp at all (goesFreeByLink),
  ...(from.freeLink ? { freeLink: true } : {}),
  // ...and a photo card's front, which storeCard puts in the card's private copy.
  ...(from.front ? { front: from.front } : {}) });

// The checks of who it goes to: the person (or the address), when it can arrive by their clock, and the email limits,
// counting `earlierAddresses` (those before it on the same list) as sent. `from` is what checkCardSender answered.
async function checkCardRecipient(senderId, body, now, from, { earlierAddresses = [], ownRowId = null, travel = null, free = false } = {}) {
  const refuse = refuseCard;
  const { design, message, sender, senderZone, signature, media, mediaFiles } = from;
  const { arrival } = body;
  const byLink = body.to.link === true;
  const toUserId = body.to.user_id || null;
  const toEmail = toUserId || byLink ? null : normalizeEscrowContact(body.to.email);
  const arrivalClosed = () => refuse(400, 'That choice isn’t open any more. Choose when it arrives again.', 'CARD_ARRIVAL_CLOSED');
  const card = {
    design: design.id, caption: design.caption, holiday: holidayCards.SEASON.holiday,
    // A thank-you card, and the year-round photo card, carry the year they were sent, where the sender lives ("THANK
    // YOU, 2027", "2027"); `holiday` stays what apps from before them read on every card.
    year: holidayCards.kindOf(design.id) ? Number(mailDelivery.localDate(now, senderZone).slice(0, 4)) : holidayCards.SEASON.year,
    arrival, sealed_until: null, take_back_until: null, to_name: null,
    // A photo card in a style that opens on another table (a faith style's candlelit one): that table's name, never the
    // style or the line, which stay in its private copy (holidayCards.photoCardMood, cardView).
    ...(holidayCards.photoCardMood(from.front) ? { mood: holidayCards.photoCardMood(from.front) } : {}),
  };
  // A card that travels (card_travel): a journey of its own when it starts one, or the pass-on's place in its journey.
  if (travel) card.travel = travel;
  else if (from.travelFrom) card.travel = { journey: crypto.randomUUID(), hop: 1, parent: null, place: null, from: from.travelFrom, to: null };

  if (toUserId) {
    const refusal = await personRefusal(senderId, toUserId);
    if (refusal) return { refusal };
    const recipientZone = (await mailDelivery.personTimeZone(toUserId)) || mailDelivery.FALLBACK_TIME_ZONE;
    // While the card round is on a person can also get a card right away (`now`); off, it isn't one of their choices.
    const open = holidayCards.arrivalsFor({ byEmail: false, ...(cardImprovementsOn() ? { all: true } : {}),
      timeZone: recipientZone, now, nextRound: mailDelivery.nextRound });
    if (!open.includes(arrival)) return arrivalClosed();
    const rightAway = arrival === 'now';
    const timing = holidayCards.personDelivery({ arrival, timeZone: recipientZone, now, nextRound: mailDelivery.nextRound });
    const people = await loadChatPeople([senderId, toUserId]);
    if (rightAway) {
      // One right-away card from a sender to the same person in a day where they live, refused here, before anything
      // is stored or a stamp is spent.
      const day = mailDelivery.localDate(now, recipientZone);
      if (await cardRightAwayThatDay(senderId, toUserId, day, ownRowId)) return cardSameDay(people.get(String(toUserId))?.displayName);
      card.instant_day = day;
    // One card from a sender to the same person for one morning, refused here, before anything is stored or a stamp is
    // spent: with digital stamps, nothing else kept one sender's 50 cards in 24 hours from all going to one mailbox.
    } else if (await cardForSameMorning(senderId, toUserId, timing.delivered_at, ownRowId)) {
      return cardSameMorning(people.get(String(toUserId))?.displayName, arrival);
    }
    Object.assign(card, { sealed_until: timing.sealed_until, take_back_until: timing.take_back_until,
      arrives_on: mailDelivery.localDate(new Date(timing.delivered_at), recipientZone),
      to_name: people.get(String(toUserId))?.displayName || null });
    return { design, message, signature, media, mediaFiles, ...freeMediaOf(from), arrival, senderZone, toUserId, toEmail: null, card, zone: recipientZone,
      senderDisplay: await signedName(senderId, toUserId),
      // Right away it is a special delivery: in their box now, with its own notice (services/cardNotice).
      delivery: { delivered_at: timing.delivered_at, special_delivery: rightAway }, escrowExpiresAt: null };
  }

  if (!byLink && toEmail === normalizeEscrowContact(sender.email || '')) {
    return refuse(400, 'Send your card to someone else.', 'CARD_TO_SELF');
  }
  // By email, all four choices (EMAIL_ARRIVALS_ALL: older apps only ever send now or sealed_christmas); a link keeps its
  // two, since it goes when its sender shares it.
  const open = holidayCards.arrivalsFor({ byEmail: true, all: !byLink, timeZone: senderZone, now, nextRound: mailDelivery.nextRound });
  if (!open.includes(arrival)) return arrivalClosed();
  // A link goes to no address, so the email limits don't count it. With digital stamps every card we email takes a
  // stamp, so a list can go to as many new addresses as there are stamps for (checkEscrowRateLimits).
  if (!byLink) {
    // A pass-on uses no stamp: three new addresses a week, as without stamps.
    const rateCheck = await checkEscrowRateLimits(senderId, toEmail, earlierAddresses, { stamps: !free && mailStamps.enabled(senderId) });
    if (rateCheck.limit === 'same_contact_scheduled') {
      return refuse(429, 'You already have a card waiting to be emailed to this address. One card to an address a month.', 'MAIL_SEND_LIMIT');
    }
    if (rateCheck.limit === 'same_contact_unsent') {
      return refuse(429, 'Your card to this address is still waiting: its email hasn’t gone out yet. Email it again from Sent, or take it back first.', 'MAIL_SEND_LIMIT');
    }
    if (rateCheck.limit === 'same_contact') {
      return refuse(429, 'You sent mail to this email address in the last 30 days. One card to an address a month.', 'MAIL_SEND_LIMIT');
    }
    if (!rateCheck.allowed) {
      return refuse(429, !free && mailStamps.enabled(senderId)
        ? 'You took back cards sent by email this week, so new email addresses wait a few days. People on Pantopus can still get one.'
        : 'You can email cards to 3 new people a week. You can send this one in a few days.', 'MAIL_SEND_LIMIT');
    }
  }
  // Sealed by email or link: until Christmas morning where the sender is, set again where they live once they open it. By
  // email it goes now, at the sender's next 7 a.m. or at 7 a.m. on Christmas morning (holidayCards.emailDelivery), and
  // waits its 90 days from then.
  const timing = holidayCards.emailDelivery({ arrival, timeZone: senderZone, now, nextRound: mailDelivery.nextRound });
  // By link, the name its sender wrote on the envelope, if any (the card round): theirs to see in Sent, and on the
  // link's own page and table. Never on a public card page or a journey page.
  const envelopeName = byLink ? linkEnvelopeName(body.to).name : '';
  Object.assign(card, byLink ? { by_link: true, ...(envelopeName ? { to_name: envelopeName } : {}) } : { to_name: maskContact(toEmail) },
    { sealed_until: timing.sealed_until });
  const emailSendAt = byLink ? null : timing.send_at;
  const waitsFrom = emailSendAt ? Math.max(now.getTime(), Date.parse(emailSendAt)) : now.getTime();
  return { design, message, signature, media, mediaFiles, ...freeMediaOf(from), arrival, senderZone, toUserId: null, toEmail, card, zone: senderZone,
    senderDisplay: await signedName(senderId, null),
    delivery: { delivered_at: now.toISOString(), special_delivery: false },
    emailSendAt: emailSendAt && Date.parse(emailSendAt) > now.getTime() ? emailSendAt : null,
    escrowExpiresAt: new Date(waitsFrom + ESCROW_EXPIRY_DAYS * 24 * 60 * 60 * 1000).toISOString() };
}

/**
 * The welcome strip's card (GET /cards `welcome`; the card round, Wave 4.1), or null: for an account under 14 days old
 * (as GET /cards/waiting) where sending is open, that has opened a Christmas card in its own mailbox and has sent
 * nothing yet (no card that wasn't taken back, no reply to one). { card_id, from_first_name, can_write_back }: the
 * newest such card, the first word of its sender's name as the Mailbox names them, and whether a reply to it can be
 * written now. An account older than that costs one read. Throws on a read failure (the caller leaves the strip out).
 */
async function cardWelcome(userId, { now, timeZone }) {
  if (!holidayCards.sendingOpen(timeZone, now)) return null;
  const { data: account, error: accountError } = await supabaseAdmin.from('User').select('created_at').eq('id', userId).maybeSingle();
  if (accountError) throw new Error(accountError.message);
  const joined = Date.parse(account?.created_at);
  if (!Number.isFinite(joined) || now.getTime() - joined > CARD_WAITING_JOINED_MS) return null;
  const [sent, opened] = await Promise.all([
    supabaseAdmin.from('Mail').select('id').eq('sender_user_id', userId)
      .or(`tags.cs.{${holidayCards.CARD_TAG}},tags.cs.{${holidayCards.REPLY_TAG}}`)
      .or('escrow_status.is.null,escrow_status.neq.withdrawn').limit(1),
    onlyDelivered(supabaseAdmin.from('Mail')
      .select(`${REPLY_ROW_SELECT}, sender_entity_id, sender_business_name, opened_at, viewed`)
      .eq('recipient_user_id', userId).eq('drawer', 'personal').contains('tags', [holidayCards.CARD_TAG])
      .or('opened_at.not.is.null,viewed.eq.true').eq('archived', false).is('deleted_at', null), now)
      .order('delivered_at', { ascending: false }).order('id', { ascending: false }).limit(5),
  ]);
  if (sent.error || opened.error) throw new Error((sent.error || opened.error).message);
  if (sent.data?.length) return null;
  const card = (opened.data || []).find((row) => holidayCards.isCard(row));
  if (!card) return null;
  const named = await nameMailSender(card, userId);
  // Whether "Write back" can be offered: replies are on, none is written yet, and the card can be answered now.
  let canWriteBack = false;
  if (repliesOn()) {
    try {
      canWriteBack = !(await mailRow(holidayCards.replyRowId(card.id))) && !(await replyOpenRefusal(card, userId, now));
    } catch (err) {
      logger.warn('Card welcome: reply not checked', { userId, error: err.message });
    }
  }
  return { card_id: card.id, from_first_name: String(named?.sender_display || '').trim().split(/\s+/)[0] || 'Someone',
    can_write_back: canWriteBack };
}

/**
 * GET /api/mailbox/cards
 * What the Send a Christmas card screens need: the season's pictures (their ids, captions, paper and heights; the
 * website serves the pictures themselves) and the collections "Pick a card" shows them in, whether sending is open, the
 * arrivals open now, and today's card once it's sent. `max_recipients` is how many one card can go to at once: a list
 * of 20 with digital stamps on (POST /cards/batch), else one.
 */
router.get('/cards', verifyToken, async (req, res) => {
  if (!cardsOn()) return sendCardsOff(res);
  try {
    const senderId = req.user.id;
    const now = new Date();
    // The sender's town for "Let it travel" (card_travel), read alongside the rest, never after it.
    const travelTown = cardTravel.travelOn() ? cardTravel.townLabel(senderId).catch(() => null) : null;
    const postage = mailStamps.enabled(senderId);
    // The stamps left, for the Mailbox row's line; the cards still load when the balance can't be read.
    // Their saved signature (founder, November 16), only while signing is on; the cards still load without it.
    // Neither depends on the time zone or today's card, so both are read alongside them.
    const stampsRead = postage ? mailStamps.balance(senderId).catch(() => null) : null;
    const savedRead = cardTableOn() ? savedCardSignature(senderId).catch(() => null) : null;
    const timeZone = (await mailDelivery.personTimeZone(senderId)) || mailDelivery.FALLBACK_TIME_ZONE;
    const [today] = await cardsSentToday(senderId, timeZone, now);
    const arrivals = (byEmail, all = false) => holidayCards.arrivalsFor({ byEmail, all, timeZone, now, nextRound: mailDelivery.nextRound });
    const controls = cardMedia.controls();
    // The card round (cardImprovementsOn): the answer says so, and with it how many photo or voice cards are still free.
    const improved = cardImprovementsOn();
    const freeMediaRead = improved && controls.photo.usable ? freeMediaAllowance(senderId).catch(() => null) : null;
    // The welcome strip under the mantel (Wave 4.1), for a new account that opened a card and has sent none.
    const welcomeRead = improved ? cardWelcome(senderId, { now, timeZone }).catch((err) => {
      logger.warn('Card welcome not read', { userId: senderId, error: err.message });
      return null;
    }) : null;
    const stamps = await stampsRead;
    const saved = await savedRead;
    const freeMedia = await freeMediaRead;
    const welcome = await welcomeRead;
    const thankYou = improved ? holidayCards.thankYouControls(timeZone, now) : null;
    // The year-round photo card, while it can be sent now by their clock and a photo can be added at all.
    const everydayPhoto = improved && controls.photo.usable ? holidayCards.everydayPhotoControls(timeZone, now) : null;
    const occasions = cardOccasions.occasions().filter((o) => cardOccasions.sendingWindow(o, timeZone, now) === 'open')
      .map(({ kind, slug, name, sealed_day }) => ({ kind, slug, name, sealed_day }));
    return res.json({
      // The apps draw the round's experience only from an answer that says so (absent while it is off).
      ...(improved ? { improved: true } : {}),
      open: holidayCards.seasonOpen(timeZone, now),
      holiday: holidayCards.SEASON.holiday,
      year: holidayCards.SEASON.year,
      closes_on: holidayCards.SEASON.closes_on,
      message_limit: holidayCards.MESSAGE_LIMIT,
      // Signing beside FROM (launch key card_table): the strokes' box and their most bytes as stored. Absent: the
      // server doesn't keep one, so the apps set the typed name. `saves`: the account can keep a signature for the
      // next cards (PUT/DELETE /cards/signature); `saved` is the one it keeps, or null. Only ever the reader's own.
      ...(cardTableOn() ? { signature: { w: holidayCards.SIGNATURE_BOX.w, h: holidayCards.SIGNATURE_BOX.h,
        max_bytes: holidayCards.SIGNATURE_MAX_BYTES, saves: true, saved } } : {}),
      // Which of a card's own photo and voice can be added now (launch key holiday_card_memories), their limits, and,
      // while they can, the bought stamp they need (founder, 2026-11-11). While the card round is on: `free_allowance`,
      // how many of the person's free photo or voice cards are left of how many, and `bought_stamp` is left out while
      // one is (so apps from before the round offer a photo and voice too) and sent as before once none is.
      media: controls.photo.usable
        ? { ...controls,
          ...(freeMedia ? { free_allowance: { limit: freeMedia.limit, remaining: freeMedia.remaining } } : {}),
          ...(freeMedia?.remaining > 0 ? {} : { bought_stamp: await boughtStampControls(senderId, postage, stamps) }) }
        : controls,
      // Thank-you cards (the card round, Wave 5), while one can be sent now by their clock: the collections and
      // designs (never among `collections` and `designs`, which stay Christmas alone), what to call one, what it
      // prints, its envelope, its arrivals, and whether Christmas cards are over (`only`). Absent: none can be sent.
      ...(thankYou ? { thank_you: thankYou } : {}),
      // The photo card (the card round, Wave 4.2), while a photo can be added at all: its design id (it is never among
      // `designs`), frames, the longest line under the photo and the shapes a photo is cropped to. Absent: no pill.
      ...(improved && controls.photo.usable ? { photo_card: holidayCards.photoCardControls() } : {}),
      // The year-round photo card (founder, December 13; server-everyday-photo-fields.md), while one can be sent now:
      // a design of its own (never `photo_card.design`), its three frames and no styles, what to call it, what it
      // prints under the photo, its envelope, its arrivals, and whether Christmas cards are over (`only`). `photo_card`
      // above stays the Christmas one, to the letter. Absent: none can be sent.
      ...(everydayPhoto ? { photo_card_everyday: everydayPhoto } : {}),
      // Cards for other days that can be made now by their clock (services/cardOccasions): the page to make one on,
      // /cards/<slug>, and what to call it. The website's Mail screen leads there; the phone apps don't read it.
      ...(cardGuestSendOn() && occasions.length ? { occasions } : {}),
      // "What's it for?" by their own clock (services/cardSheet), as on the public list: every occasion, its page and the
      // words people type for it, for Mail, search and the apps' own sheet.
      ...(cardGuestSendOn() && occasions.length ? { sheet: cardSheet.cardSheet(timeZone, now, { photo: cardGuestPhotoOn() }) } : {}),
      // "{first name}’s card is on your mantel" (Wave 4.1): the card, whose it is, whether they can write back to it,
      // and the stamps they can send with (null when the balance can't be read). Absent: no strip.
      ...(welcome ? { welcome: { ...welcome, stamps: stamps ? stamps.available : null } } : {}),
      // A long passage's verse isn't printed under its card on "Pick a card" (holidayCards.pickACardDesign).
      designs: holidayCards.DESIGNS.map(holidayCards.pickACardDesign),
      // Each with its short name, public name, opening card and (Christmas with Jesus Christ) parts: older apps ignore them.
      collections: holidayCards.COLLECTIONS,
      // The order "One from each collection" draws them in (SPEC E2); the shelves keep the collections' order.
      opening: holidayCards.OPENING,
      // The shelves (launch key card_shelves). Absent: today's "Pick a card".
      ...(cardShelvesOn() ? { shelves: true } : {}),
      // By email, `email` is the two choices older apps word; `email_all` the four (an email at your next 7 a.m. or on
      // Christmas morning, next_round_at and christmas_morning_at below), for apps that word them.
      // `person_all` (the card round): a person's choices with Right away among them, for apps that word it; `person`
      // stays what apps from before the round read.
      arrivals: { person: arrivals(false), email: arrivals(true), email_all: arrivals(true, true),
        ...(improved ? { person_all: arrivals(false, true) } : {}) },
      next_round_at: mailDelivery.nextRound(timeZone, now).toISOString(),
      christmas_morning_at: holidayCards.christmasMorning(timeZone).toISOString(),
      time_zone: timeZone,
      today: !postage && today ? holidayCards.sentSummary(today, now) : null,
      postage_enabled: postage,
      // A card by link takes no stamp, with its sender's own photo too; a voice greeting on it does (goesFreeByLink).
      // Absent: a link costs what any card does (stamps are off, or a server from before December 23, 2026).
      ...(postage && cardTableOn() ? { link_free: true } : {}),
      stamps,
      max_recipients: postage ? CARD_LIST_MAX : 1,
      // "Help me write it" can be used now (launch key card_note_help). Absent: the apps show no button.
      ...(cardNoteHelpOn() ? { note_help: true } : {}),
      // "Let it travel" (launch key card_travel): the switch is on to begin with (D5), the sender's town ("Boise, ID", or
      // null: the apps ask "Where does it start?" once, D4) and how many people one person may pass a card to (D1).
      // Absent while the key is off: the apps show no switch.
      // While the card round is on, `default_on: false`: an app that reads `improved` starts the switch off (founder,
      // November 28); absent, it starts on, as before.
      ...(travelTown ? { travel: { on: true, town: await travelTown, places: cardTravel.PLACES,
        ...(improved ? { default_on: false } : {}) } } : {}),
    });
  } catch (err) {
    logger.error('Cards read error', { error: err.message, userId: req.user.id });
    return res.status(503).json({ error: 'Couldn’t load the Christmas cards. Try again in a moment.', code: 'CARDS_UNAVAILABLE' });
  }
});

// A sender's saved card signature (founder, November 16): kept on their own MailPreferences row (one a person; its
// row security lets only them read it) when they tick "Keep this signature for my next cards", so the next card on any
// app starts signed. Same shape and checks as a card's signature; never logged.
async function savedCardSignature(userId) {
  const { data, error } = await supabaseAdmin
    .from('MailPreferences').select('card_signature').eq('user_id', userId).maybeSingle();
  if (error) throw error;
  return holidayCards.cleanSignature(data?.card_signature ?? null).signature || null;
}

const cardSignatureLimiter = rateLimit({
  windowMs: 60 * 60 * 1000,
  limit: 60,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  keyGenerator: (req) => `card-signature-${req.user?.id}`,
  message: { error: 'Too many at once. Try again later.', code: 'CARD_SIGNATURE_LIMIT' },
});
const saveCardSignatureSchema = Joi.object({ signature: CARD_SIGNATURE_FIELD.required().invalid(null) });

/**
 * PUT /api/mailbox/cards/signature  { signature: { w: 400, h: 100, strokes } }
 * Keep this signature for the sender's next cards (launch key card_table), replacing any saved one. Answers
 * { signature } as kept; 400 CARD_SIGNATURE_INVALID or CARD_SIGNATURE_TOO_LONG when it can't be kept.
 */
router.put('/cards/signature', verifyToken, cardSignatureLimiter, validate(saveCardSignatureSchema), async (req, res) => {
  if (!cardTableOn()) return sendCardsOff(res);
  const signed = holidayCards.cleanSignature(req.body.signature);
  if (signed.refusal === 'CARD_SIGNATURE_TOO_LONG') {
    return res.status(400).json({ error: 'Sign a little more simply to keep it.', code: signed.refusal });
  }
  if (signed.refusal || !signed.signature) {
    return res.status(400).json({ error: 'Your signature didn’t come through. Sign again.', code: 'CARD_SIGNATURE_INVALID' });
  }
  try {
    const { error } = await supabaseAdmin.from('MailPreferences').upsert(
      { user_id: req.user.id, card_signature: signed.signature, updated_at: new Date().toISOString() },
      { onConflict: 'user_id' },
    );
    if (error) throw error;
    return res.json({ signature: signed.signature });
  } catch (err) {
    logger.error('Card signature save error', { error: err.message, userId: req.user.id });
    return res.status(503).json({ error: 'Couldn’t keep your signature just now. Try again in a moment.', code: 'CARD_SIGNATURE_UNAVAILABLE' });
  }
});

/**
 * DELETE /api/mailbox/cards/signature
 * Forget the sender's saved signature (launch key card_table). Cards already sent keep theirs. Answers 204.
 */
router.delete('/cards/signature', verifyToken, cardSignatureLimiter, async (req, res) => {
  if (!cardTableOn()) return sendCardsOff(res);
  try {
    const { error } = await supabaseAdmin.from('MailPreferences')
      .update({ card_signature: null, updated_at: new Date().toISOString() }).eq('user_id', req.user.id);
    if (error) throw error;
    return res.status(204).end();
  } catch (err) {
    logger.error('Card signature forget error', { error: err.message, userId: req.user.id });
    return res.status(503).json({ error: 'Couldn’t forget your signature just now. Try again in a moment.', code: 'CARD_SIGNATURE_UNAVAILABLE' });
  }
});

/**
 * GET /api/mailbox/cards/designs
 * Public (no sign-in; on with Christmas cards): the season's pictures for the public card pages (/cards, /cards/<slug>),
 * where the Christmas card ads send people (founder, November 13: the pages open without the rest of card_table).
 * Only what's printed on a card anyway, never anyone's card, and `free_cards` while digital stamps are on (with the card
 * round on, `improved` and `media_free_limit` too). Cached an hour.
 */
router.get('/cards/designs', (req, res) => {
  if (!cardsOn()) return sendCardsOff(res);
  res.set('Cache-Control', 'public, max-age=3600');
  const occasions = cardGuestSendOn() ? holidayCards.occasionsPublic(mailDelivery.FALLBACK_TIME_ZONE, new Date(), { photo: cardGuestPhotoOn() }) : [];
  return res.json({
    year: holidayCards.SEASON.year,
    // Whether a Christmas card can be sent now, by Pacific time. An older answer has no `open`: it can.
    open: holidayCards.seasonOpen(mailDelivery.FALLBACK_TIME_ZONE),
    collections: holidayCards.COLLECTIONS,
    opening: holidayCards.OPENING,
    designs: holidayCards.DESIGNS.map((design) => {
      const { id, number, slug, caption, paper, collection, table, mood, verse } = design;
      return { id, number, slug, caption, paper, collection, table, mood, ...(verse ? { verse } : {}), credit: holidayCards.listedCredit(design) };
    }),
    // The shelves, a page per collection (launch key card_shelves). Absent: today's pages.
    ...(cardShelvesOn() ? { shelves: true } : {}),
    // The pictures and collections taken out of Pantopus (founder, 2026-11-30), never among the fields above: only so
    // the website sends their old pages (/cards/<slug>, /cards/collection/<slug>) to /cards, and still draws a card
    // already sent with one whose sender made it public (/cards/<slug>?card=<id>). Older websites ignore it.
    retired: {
      collections: holidayCards.RETIRED_COLLECTION_SLUGS,
      designs: holidayCards.RETIRED_DESIGNS.map(({ id, number, slug, caption, paper, table, mood }) => ({ id, number, slug, caption, paper, table, mood })),
    },
    // Thank-you cards (the card round, Wave 5), for the website's pages: every thank-you collection there is, each
    // with its days and whether it is open now by Pacific time (nobody is signed in here), and their designs. The
    // fields above stay Christmas alone. Absent while the round is off.
    ...(holidayCards.thankYouPublic(mailDelivery.FALLBACK_TIME_ZONE) ? { thank_you: holidayCards.thankYouPublic(mailDelivery.FALLBACK_TIME_ZONE) } : {}),
    // The year-round photo card, while CARD_EVERYDAY is on: what to call it and whether it is open now by Pacific
    // time, so the pages can offer it. It has no page or picture of its own here (its front is the sender's photo).
    ...(holidayCards.everydayPhotoPublic(mailDelivery.FALLBACK_TIME_ZONE) ? { photo_card_everyday: holidayCards.everydayPhotoPublic(mailDelivery.FALLBACK_TIME_ZONE) } : {}),
    // With digital stamps on for everyone: the free cards an account starts with, for the pages' "first 7 are free".
    // `link_free`: a card by link is free for members as well (goesFreeByLink), so the pages may say so.
    ...(mailStamps.enabled() ? { free_cards: mailStamps.FREE_CARDS, ...(cardTableOn() ? { link_free: true } : {}) } : {}),
    // The card round (cardImprovementsOn), for the public pages (the pricing page, polish P1): `improved`, as on
    // GET /cards, and, while a person's first photo or voice cards are free (with digital stamps on for everyone and a
    // photo addable, as GET /cards gives `free_allowance`), how many. Both absent while the round is off.
    ...(cardImprovementsOn() ? { improved: true } : {}),
    ...(publicMediaFreeLimit() > 0 ? { media_free_limit: publicMediaFreeLimit() } : {}),
    // A card can be made and shared by link without an account (POST /cards/guest), for the public card pages.
    ...(cardGuestSendOn() ? { guest_send: true } : {}),
    // Cards for other days (services/cardOccasions), each a page of its own (/cards/<slug>): its pictures, words and
    // days, and whether it can be sent now by Pacific time. Absent while they are off.
    ...(occasions.length ? { occasions } : {}),
    // "What's it for?", the page every card starts from (services/cardSheet): every occasion's stamp, name, place and days,
    // and what people type for it. Absent while those cards are off: Christmas is then all there is.
    ...(occasions.length ? { sheet: cardSheet.cardSheet(mailDelivery.FALLBACK_TIME_ZONE, new Date(), { photo: cardGuestPhotoOn() }) } : {}),
  });
});

// The free photo or voice cards a person starts with, for the public list: none unless digital stamps are on for
// everyone and a photo can be added at all (cardMediaFreeLimit is none while the card round is off).
function publicMediaFreeLimit() {
  return mailStamps.enabled() && cardMedia.controls().photo.usable ? cardMediaFreeLimit() : 0;
}

// POST /cards/shared: how sharing is used, nothing else. A hand can't share faster than this.
const cardSharedLimiter = rateLimit({
  windowMs: 60 * 60 * 1000,
  limit: 120,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  keyGenerator: (req) => `card-shared-${req.user?.id}`,
  message: { error: 'Too many at once. Try again later.', code: 'CARD_SHARED_LIMIT' },
});
const cardSharedSchema = Joi.object({
  design: Joi.string().max(64).required(),
  kind: Joi.string().valid('instagram', 'facebook', 'email', 'link', 'save', 'more').required(),
  format: Joi.string().valid('story', 'post', 'link', 'video').required(),
  with_note: Joi.boolean().required(),
});

/**
 * POST /api/mailbox/cards/shared  { design, kind, format, with_note }
 * Someone shared a card (launch key card_table): a count for the founder of whether sharing works. The picture and note
 * stay on their device; this records only which picture and how. Answers 204.
 */
router.post('/cards/shared', verifyToken, cardSharedLimiter, validate(cardSharedSchema), async (req, res) => {
  if (!cardTableOn()) return sendCardsOff(res);
  const { design, kind, format, with_note: withNote } = req.body;
  if (!holidayCards.designById(design)) return res.status(400).json({ error: 'Pick one of the Christmas cards.', code: 'CARD_DESIGN_UNKNOWN' });
  await logMailEvent('holiday_card_shared', null, req.user.id, { design, kind, format, withNote });
  return res.status(204).end();
});

/**
 * GET /api/mailbox/cards/share-video/:design
 * The video a card shares as (launch key card_share_video): the picture's card arriving on the table, made once per
 * picture (frontend/apps/web/scripts/film-card-videos.cjs) and kept in public storage. It never holds a note or a name,
 * so it is the same for everyone who shares that picture. 404 while the key is off, for a picture that isn't one of
 * the cards, or for one whose film isn't in storage yet (a new picture before its film is uploaded): the apps then show
 * only pictures. A sealed card's sheet doesn't ask.
 */
router.get('/cards/share-video/:design', verifyToken, async (req, res) => {
  if (!cardShareVideoOn()) return sendCardsOff(res);
  const design = holidayCards.designById(String(req.params.design || ''));
  if (!design) return sendCardsOff(res);
  const url = getPublicUrl(`card-videos/v1/${design.id}.mp4`);
  if (!(await cardFilmStored(url))) return sendCardsOff(res);
  res.set('Cache-Control', 'private, max-age=3600');
  return res.json({ url, width: 1080, height: 1920 });
});

// Whether a picture's film is in public storage, asked of the storage itself (one request for its first byte). A film
// that is there is remembered until the server restarts (films are never taken away; a changed one goes to a new
// folder). A plain "not there" (404 or 403, or Supabase storage's 400 whose body says 404) is remembered for 10 minutes,
// so a film the founder uploads shows its Video choice within 10 minutes, with no server change. A check with no clear
// answer (a timeout, a network error, a 5xx, anything else) is asked again after a minute, so one slow moment at the
// storage doesn't hide a film that is there for long.
const CARD_FILM_MISSING_MS = 10 * 60 * 1000;
const CARD_FILM_UNCLEAR_MS = 60 * 1000;
const cardFilms = new Map(); // url -> { stored: true } | { stored: false, until } | { asking: Promise<boolean> }
async function cardFilmStored(url) {
  const known = cardFilms.get(url);
  if (known?.stored) return true;
  if (known?.asking) return known.asking;
  if (known && Date.now() < known.until) return false;
  const asking = fetch(url, { headers: { Range: 'bytes=0-0' }, signal: AbortSignal.timeout(4000) })
    .then(async (response) => {
      if (response.ok) {
        await response.body?.cancel().catch(() => {});
        return { stored: true };
      }
      const said = await response.text().catch(() => '');
      const missing = response.status === 404 || response.status === 403
        || (response.status === 400 && /"statusCode"\s*:\s*"40[34]"/.test(said));
      if (!missing) logger.warn('Card film check had no clear answer', { url, status: response.status });
      return { stored: false, until: Date.now() + (missing ? CARD_FILM_MISSING_MS : CARD_FILM_UNCLEAR_MS) };
    })
    .catch((error) => {
      logger.warn('Card film check failed', { url, error: error.message });
      return { stored: false, until: Date.now() + CARD_FILM_UNCLEAR_MS };
    })
    .then((answer) => {
      cardFilms.set(url, answer);
      return answer.stored;
    });
  cardFilms.set(url, { asking });
  return asking;
}

// ---- A card's own photo and voice (launch key holiday_card_memories; services/holidayCardMedia) ----
// Added as soon as it's chosen, one at a time, each its own private File and S3 object. A send names them by id
// (POST /cards `photo`, `voice`); a file id never opens anything by itself.

const cardMediaLimiter = rateLimit({
  windowMs: 60 * 60 * 1000,
  limit: 60,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  keyGenerator: (req) => `card-media-${req.user?.id}`,
  message: { error: 'Too many at once. Try again later.', code: 'CARD_MEDIA_LIMIT' },
});
// Held in memory: a photo is at most 10 MiB as it comes (a Live Photo's moving part 15), and is read whole to be made
// into the card's copy. Each kind's own limit is checked again once its kind is read.
const cardMediaParts = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: Math.max(cardMedia.PHOTO.max_bytes, cardMedia.LIVE.max_bytes), files: 1, fields: 4, parts: 6, fieldSize: 256 },
}).single('file');
const cardMediaInvalid = (res) => res.status(400)
  .json({ error: 'Send one photo, Live Photo clip or voice greeting as "file", with its kind.', code: 'CARD_MEDIA_INVALID' });
const cardMediaTooLarge = (res, kind) => {
  if (kind === 'voice') {
    return res.status(413).json({ error: 'This recording is too large. Record a shorter greeting.', code: 'CARD_VOICE_TOO_LARGE' });
  }
  const tooLarge = kind === 'live' ? cardMedia.liveTooLarge() : cardMedia.photoTooLarge();
  return res.status(413).json({ error: tooLarge.message, code: tooLarge.code });
};

/**
 * POST /api/mailbox/cards/media  multipart: `file` and `kind` (photo | voice | live)
 * Adds a photo, a Live Photo's moving part or a voice greeting for a card the sender is writing. A photo is stored as
 * the card keeps it: upright, at most 2400 px on its long side, a JPEG with no metadata (the original is never kept). A
 * voice greeting is AAC-LC in an ordinary or fragmented MP4, at most 5 MiB and 60 seconds, stored as it came with its
 * metadata boxes blanked; its length is read from the file (`duration_ms`, which the apps show). A Live Photo's moving
 * part (`live`, founder November 16) is an MP4 or QuickTime clip of at most 15 MiB and 10 seconds, stored as it came
 * with its location, camera and title tags blanked; a send names it as `photo_live`, beside its `photo`. Answers 201
 * { media, expires_at }: `media` as a send names it (file_id, kind, mime_type, size, width and height, or duration_ms),
 * sendable by its uploader until `expires_at` (72 hours). Refusals: 415 CARD_PHOTO_UNREADABLE / CARD_PHOTO_NOT_STILL,
 * 413 CARD_PHOTO_TOO_LARGE, 415 CARD_VOICE_UNREADABLE (WebM, Ogg, MP3, video, damaged), 413 CARD_VOICE_TOO_LONG /
 * CARD_VOICE_TOO_LARGE, 415 CARD_LIVE_UNREADABLE, 413 CARD_LIVE_TOO_LONG / CARD_LIVE_TOO_LARGE, 503
 * CARD_MEDIA_UNAVAILABLE.
 */
router.post('/cards/media', verifyToken, cardMediaLimiter, (req, res, next) => {
  if (!cardMedia.memoriesOn()) return sendCardsOff(res);
  return cardMediaParts(req, res, (error) => {
    if (!error) return next();
    if (error.code === 'LIMIT_FILE_SIZE') return cardMediaTooLarge(res, req.body?.kind);
    return cardMediaInvalid(res);
  });
}, async (req, res) => {
  const userId = req.user.id;
  const kind = String(req.body?.kind || '');
  if (!['photo', 'voice', 'live'].includes(kind) || !req.file?.buffer?.length) return cardMediaInvalid(res);
  try {
    if (kind === 'live') {
      // A Live Photo's few seconds of video, stored as it came with its tags blanked (services/holidayCardMedia cardLive).
      if (req.file.buffer.length > cardMedia.LIVE.max_bytes) return cardMediaTooLarge(res, 'live');
      const clip = await cardMedia.cardLive(req.file.buffer);
      const { file } = await cardMedia.storeUpload({ userId, kind, buffer: clip.buffer, mimeType: clip.mimeType, ext: clip.ext,
        facts: { duration_ms: clip.durationMs } });
      logMailEvent('holiday_card_media_added', null, userId, { kind });
      return res.status(201).json({ media: cardMedia.mediaRef(file), expires_at: cardMedia.expiresAt(file) });
    }
    if (kind === 'voice') {
      if (!cardMedia.voiceOn()) {
        return res.status(403).json({ error: 'Voice greetings on cards aren’t open yet.', code: 'CARD_MEDIA_OFF' });
      }
      // AAC-LC in MP4, at most 5 MiB and 60 seconds, stored as it came (its metadata boxes blanked; services/cardVoice).
      if (req.file.buffer.length > cardMedia.VOICE.max_bytes) return cardMediaTooLarge(res, 'voice');
      const voice = cardVoice.checkVoice(req.file.buffer);
      const { file } = await cardMedia.storeUpload({ userId, kind, buffer: req.file.buffer, mimeType: 'audio/mp4',
        facts: { duration_ms: voice.durationMs } });
      logMailEvent('holiday_card_media_added', null, userId, { kind });
      return res.status(201).json({ media: cardMedia.mediaRef(file), expires_at: cardMedia.expiresAt(file) });
    }
    if (req.file.buffer.length > cardMedia.PHOTO.max_bytes) return cardMediaTooLarge(res, 'photo');
    const photo = await cardMedia.cardPhoto(req.file.buffer, req.file.mimetype);
    const { file } = await cardMedia.storeUpload({ userId, kind, buffer: photo.buffer, mimeType: 'image/jpeg',
      facts: { width: photo.width, height: photo.height } });
    logMailEvent('holiday_card_media_added', null, userId, { kind });
    return res.status(201).json({ media: cardMedia.mediaRef(file), expires_at: cardMedia.expiresAt(file) });
  } catch (err) {
    if (err.refusal) return res.status(err.status).json({ error: err.message, code: err.code });
    logger.error('Card media upload error', { error: err.message, userId });
    return res.status(503).json({ error: 'Couldn’t add it just now. Try again in a moment.', code: 'CARD_MEDIA_UNAVAILABLE' });
  }
});

/**
 * GET /api/mailbox/cards/media/:fileId
 * The uploader's own photo or voice, for Write on the back and Look it over: its bytes, private and no-store (a voice
 * also by byte range). Anyone else: 404. Once sent, the same bytes also open from Sent (GET /sent/:id/card-media/:fileId).
 */
router.get('/cards/media/:fileId', verifyToken, async (req, res) => {
  res.set('Cache-Control', 'private, no-store');
  if (!cardMedia.memoriesOn()) return sendCardsOff(res);
  try {
    const file = await cardMedia.ownFile(req.params.fileId, req.user.id);
    return file ? await cardMedia.send(req, res, file) : cardMedia.notFound(res);
  } catch (err) {
    logger.error('Card media preview error', { error: err.message, userId: req.user.id });
    if (!res.headersSent) return res.status(503).json({ error: 'Couldn’t open it just now. Try again in a moment.', code: 'CARD_MEDIA_UNAVAILABLE' });
    return undefined;
  }
});

/**
 * GET /api/mailbox/cards/arrivals?to=<user_id>
 * When a card to this person can come, by their clock rather than the sender's: the arrivals open for them and the day
 * of their next 7 a.m. mail where they live (`next_round_on`, "2026-10-31"), which "Seal it for the day" names. The
 * same checks as sending to them; their time zone itself isn't sent.
 */
router.get('/cards/arrivals', verifyToken, async (req, res) => {
  if (!cardsOn()) return sendCardsOff(res);
  const senderId = req.user.id;
  const { error: badTo, value: toUserId } = Joi.string().uuid().required().validate(req.query.to);
  if (badTo) {
    return res.status(404).json({ error: 'We couldn’t find that person. Search for them again.', code: 'MAIL_RECIPIENT_NOT_FOUND' });
  }
  try {
    // The person's clock is read alongside the checks and used only once they pass (it never fails: an unreadable
    // zone is null).
    const zoneRead = mailDelivery.personTimeZone(toUserId);
    const refusal = await personRefusal(senderId, toUserId);
    if (refusal) return res.status(refusal.status).json(refusal.body);
    const now = new Date();
    const timeZone = (await zoneRead) || mailDelivery.FALLBACK_TIME_ZONE;
    const improved = cardImprovementsOn();
    return res.json({
      // The card round: the answer says so, and `arrivals_all` has Right away among their choices (GET /cards
      // arrivals.person_all, by their clock).
      ...(improved ? { improved: true } : {}),
      arrivals: holidayCards.arrivalsFor({ byEmail: false, timeZone, now, nextRound: mailDelivery.nextRound }),
      ...(improved ? { arrivals_all: holidayCards.arrivalsFor({ byEmail: false, all: true, timeZone, now, nextRound: mailDelivery.nextRound }) } : {}),
      next_round_on: mailDelivery.localDate(mailDelivery.nextRound(timeZone, now), timeZone),
    });
  } catch (err) {
    logger.error('Card arrivals read error', { error: err.message, userId: senderId });
    return res.status(503).json({ error: 'Couldn’t check when it would arrive. Try again in a moment.', code: 'CARD_UNAVAILABLE' });
  }
});

// How long after joining a new account's apps open a card waiting for it ("Joined for a card", TABCARD section 3).
const CARD_WAITING_JOINED_MS = 14 * 24 * 60 * 60 * 1000;

/**
 * GET /api/mailbox/cards/waiting
 * The Christmas card someone joined for: the newest unopened card in the caller's own Me mailbox (delivered, in
 * Incoming, not archived, filed or deleted), while their account is under 14 days old. The apps ask once per account on a
 * device and open it as tapping it in the Mailbox does. 200 { card: null } when there is none, the account is older, or
 * cards aren't open (the launch key is off, or sending closed where they live: the "Send a Christmas card" row's rule);
 * otherwise { card: { mail_id, from_first_name, sealed } }. The first name is the first word of the name on the envelope
 * (the sender's Local Profile, as the Mailbox names them), never their private account name. 503 when it can't be read.
 */
router.get('/cards/waiting', verifyToken, async (req, res) => {
  const none = () => res.json({ card: null });
  if (!cardsOn()) return none();
  const userId = req.user.id;
  try {
    const now = new Date();
    const [{ data: account, error: accountError }, timeZone] = await Promise.all([
      supabaseAdmin.from('User').select('created_at').eq('id', userId).maybeSingle(),
      mailDelivery.personTimeZone(userId),
    ]);
    if (accountError) throw new Error(accountError.message);
    // While a card of any kind can be sent where they live (thank-you cards too, while the card round is on).
    if (!holidayCards.sendingOpen(timeZone || mailDelivery.FALLBACK_TIME_ZONE, now)) return none();
    const joined = Date.parse(account?.created_at);
    if (!Number.isFinite(joined) || now.getTime() - joined > CARD_WAITING_JOINED_MS) return none();
    // Unopened as the Mailbox counts it: opened neither in a reader (opened_at) nor marked read (viewed).
    const { data: rows, error } = await onlyDelivered(supabaseAdmin.from('Mail')
      .select('id, sender_user_id, sender_entity_id, sender_business_name, sender_display, mail_extracted, delivered_at')
      .eq('recipient_user_id', userId)
      .eq('drawer', 'personal')
      .contains('tags', [holidayCards.CARD_TAG])
      .eq('viewed', false)
      .is('opened_at', null)
      .in('lifecycle', ['delivered', 'opened'])
      .eq('archived', false)
      .is('deleted_at', null), now)
      .order('delivered_at', { ascending: false })
      .order('id', { ascending: false })
      .limit(5);
    if (error) throw new Error(error.message);
    const mail = (rows || []).find((row) => holidayCards.isCard(row));
    if (!mail) return none();
    const named = await nameMailSender(mail, userId);
    const fromFirstName = String(named?.sender_display || '').trim().split(/\s+/)[0] || 'Someone';
    return res.json({ card: { mail_id: mail.id, from_first_name: fromFirstName, sealed: holidayCards.isSealed(mail, now) } });
  } catch (err) {
    logger.error('Waiting card read error', { error: err.message, userId });
    return res.status(503).json({ error: 'Couldn’t check your mail just now. Try again in a moment.', code: 'CARDS_UNAVAILABLE' });
  }
});

// ---- The card loop, counted (December card push): server-recorded FunnelEvent rows (services/funnelEvents) ----
// Counts only: never a name, an address, a note, a picture, or the id of a card or of the person it went to. Each is
// recorded after the answer is decided and never awaited by it, so sending, opening and claiming are no slower.
/** How a card went: to a person on Pantopus, by email, or by link. */
const cardVia = (mail) => (holidayCards.isByLink(mail) ? 'link' : mail?.escrow_status ? 'email' : 'person');
/** For counting: the day a card is for ("new_year"), on the cards that have one (services/cardOccasions). */
const cardOccasionMeta = (mail) => (mail?.mail_extracted?.card?.occasion ? { occasion: mail.mail_extracted.card.occasion } : {});
// card_page_seen is written on a public GET, so reloading a working link must not grow FunnelEvent without bound: at most
// one row a minute for each card, per process, from its readers and (apart, so a web visit still counts once) from the
// web page's own server. A small map of when each was last counted, pruned of anything older than the minute.
const PAGE_SEEN_GAP_MS = 60 * 1000;
const PAGE_SEEN_MAX_KEYS = 10000;
const pageSeenAt = new Map();
function pageSeenDue(key, now = Date.now()) {
  const last = pageSeenAt.get(key);
  if (last !== undefined && now - last < PAGE_SEEN_GAP_MS) return false;
  if (pageSeenAt.size >= PAGE_SEEN_MAX_KEYS) {
    for (const [k, at] of pageSeenAt) if (now - at >= PAGE_SEEN_GAP_MS) pageSeenAt.delete(k);
    // Still full of fresh keys (a flood of different links): skip counting rather than grow.
    if (pageSeenAt.size >= PAGE_SEEN_MAX_KEYS) return false;
  }
  pageSeenAt.set(key, now);
  return true;
}
/** How long after it was sent a card was taken: under an hour, a day, a week, or later. */
function cardTakenAfter(sentAt, now = Date.now()) {
  const ms = now - Date.parse(sentAt);
  if (!(ms < 7 * 86400000)) return 'later';
  return ms < 3600000 ? 'lt_1h' : ms < 86400000 ? 'lt_1d' : 'lt_7d';
}
/** card_sent for a card storeCard stored, with the bucket its stamp came from (read after the answer). */
function recordCardSent(mailId, { senderId, via, listSize, travels, postage }) {
  (async () => {
    let stamp = 'none';
    if (postage) {
      const { data } = await supabaseAdmin.from('MailStampLedger').select('bucket').eq('event_key', `send:${mailId}`).maybeSingle();
      stamp = data?.bucket === 'paid' ? 'paid' : data?.bucket === 'free' ? 'free' : 'none';
    }
    await recordFunnelEvent('card_sent', { userId: senderId, meta: { via, list_size: listSize || 1, stamp, travels } });
  })().catch((err) => logger.warn('Card sent not counted', { error: err.message }));
}

// A card that went right away to a person (mail_extracted.card.instant_day) is announced once (services/cardNotice):
// as it is stored, and again on any repeat of its send, which is safe (the notice is kept once per card) and covers a
// send that stored the card and stopped before telling them. Never awaited: the answer doesn't wait for it.
function announceRightAwayCard(mail) {
  if (!mail?.mail_extracted?.card?.instant_day || !mail.recipient_user_id || mail.escrow_status) return;
  void cardNotice.announceRightAway({ mailId: mail.id, recipientUserId: mail.recipient_user_id, senderName: mail.sender_display });
}

/**
 * Store a card that passed checkCard and answer as its send does ({ status, body }): 201 { card } (with { link } by
 * link), or why it didn't go. With digital stamps on, the database takes the card's stamp as it stores it, free ones
 * first, or refuses it (mail_stamp_card_accounting), so a card that isn't stored costs nothing. A card by link takes
 * none (goesFreeByLink). `listSize`: it went
 * with others on one list (POST /cards/batch). Throws when it can't tell what became of the card.
 */
async function storeCard(send) {
  const { checked, free = false } = send;
  // A card with its own photo or voice while the sender has free ones to use (the card round; checked.freeMedia): it
  // is stored asking for a free place when one looks left (`mediaFree` says so for a card on a list), and the database,
  // counting under the sender's stamp lock, either gives it one or refuses with CARD_MEDIA_FREE_USED. Then it is
  // stored again as every such card was before: one that spends a bought stamp, or isn't stored.
  const allowance = !free && !checked.freeLink && (checked.media || checked.mediaFiles?.length) ? checked.freeMedia || null : null;
  if (allowance && (send.mediaFree ?? allowance.remaining > 0)) {
    const answer = await storeCardOnce({ ...send, mediaFreeOf: allowance.limit });
    if (answer !== MEDIA_FREE_USED) return answer;
  }
  return storeCardOnce({ ...send, mediaFreeOf: 0 });
}
// storeCardOnce's answer when the database found none of the sender's free photo or voice cards left for this one.
const MEDIA_FREE_USED = Symbol('CARD_MEDIA_FREE_USED');

// One try of storeCard. `mediaFreeOf`: above 0, the card asks for one of that many free photo or voice cards.
// `tied`: its list already tied its photo and voice to it (POST /cards/batch), and unties what wasn't stored.
async function storeCardOnce({ senderId, checked, requestId, rowId, digest, now, listSize = null, free = false, tied = false, mediaFreeOf = 0 }) {
  const { design, message, signature, media, mediaFiles = [], arrival, senderZone, toUserId, toEmail, card, delivery } = checked;
  // `free`: a card passed on (card_travel) is stored with no postage mark, so the database takes no stamp for it, and it
  // is never the day's card (settled as it's stored). So is one by link that takes none (goesFreeByLink), which says so
  // itself: `free_link`, the server's mark alone (its sender reads `no_stamp`, holidayCards.sentSummary).
  const freeLink = checked.freeLink === true;
  const postage = !free && !freeLink && mailStamps.enabled(senderId);
  if (requestId) card.request = { id: requestId, digest, ...(postage || free || freeLink ? { settled_at: now.toISOString() } : {}) };
  if (postage) card.postage_v1 = true;
  if (freeLink) card.free_link = true;
  // A card with its own photo or voice spends a bought stamp, or isn't stored (mail_stamp_card_accounting). The mark is
  // the server's alone: GET routes never show it (services/mailPiece). On one of the sender's free ones it carries
  // `media_free` instead, with how many they have (`media_free_limit`), and takes a stamp like a card without them;
  // those marks are the server's alone too.
  delete card.media_stamp;
  delete card.media_free;
  delete card.media_free_limit;
  // By link with no voice, a photo leaves no mark: it takes neither.
  const marksMedia = !freeLink && Boolean(media || mediaFiles.length);
  if (marksMedia && mediaFreeOf > 0) Object.assign(card, { media_free: true, media_free_limit: mediaFreeOf });
  else if (marksMedia) card.media_stamp = 'paid';
  const byLink = Boolean(card.by_link);
  // A link's token, and an email's, come from the row's id (so a retry of the email carries the same link), so the id is
  // known before the insert. Without the server's secret an email's token is random, as it always was.
  const linkRowId = byLink || toEmail ? (rowId || crypto.randomUUID()) : null;
  const emailToken = toEmail ? holidayCards.cardEmailToken(linkRowId) : '';
  const escrow = toEmail || byLink
    ? { token: byLink ? cardLinkOf(linkRowId).token : (emailToken || crypto.randomBytes(32).toString('hex')),
      expiresAt: checked.escrowExpiresAt }
    : null;

  // A photo or voice is tied to the card's id (from its request ID) before the card is stored, so its routes can tell
  // whose it is; a send that loses one to another card meanwhile is refused (services/holidayCardMedia).
  if (!tied && mediaFiles.length) {
    try {
      await cardMedia.bind(rowId, mediaFiles);
    } catch (bindErr) {
      if (bindErr.refusal) return { status: bindErr.status, body: { error: bindErr.message, code: bindErr.code } };
      logger.warn('Card media not tied', { senderId, error: bindErr.message });
      return cardUnavailable();
    }
  }
  const untie = () => (!tied && mediaFiles.length ? cardMedia.unbind(rowId, mediaFiles) : null);

  // The note, the signature and the card's own photo and voice live only in the card's private stored copy, never in
  // the Mail row (services/holidayCards).
  let objectResult;
  try {
    objectResult = await createMailObject({ senderId, objectPayload: {
      version: 'mailjson_v1', objectFormat: 'plain_text', mimeType: 'text/plain',
      envelope: { type: 'letter', subject: holidayCards.subjectOf(card), attachments: [] },
      recipient: toUserId
        ? { mode: 'user', userId: toUserId, deliveryTargetType: 'user', deliveryTargetId: toUserId }
        : { mode: 'contact' },
      // A photo card's frame and line too (holidayCards.frontOf): the sender's own words, so here and never in the row.
      body: { content: message, payload: { card, ...(signature ? { signature } : {}), ...(media ? { media } : {}),
        ...(checked.front ? { front: checked.front } : {}) } },
      createdAt: now.toISOString(),
    } });
  } catch (objectErr) {
    logger.warn('Card copy not stored', { senderId, error: objectErr.message });
    await untie();
    return cardUnavailable();
  }

  const stored = {
    ...(linkRowId || rowId ? { id: linkRowId || rowId } : {}),
    sender_user_id: senderId, sender_entity_id: null, sender_display: checked.senderDisplay,
    sender_trust: 'pantopus_user', sender_business_name: null, sender_address: null,
    // "A Christmas card", or "A thank-you card": what every list, and an app that doesn't know cards, shows.
    type: 'letter', subject: holidayCards.subjectOf(card), display_title: holidayCards.subjectOf(card), content: '', content_excerpt: '',
    preview_text: null, attachments: [], payout_amount: null, category: holidayCards.CARD_TAG,
    tags: [holidayCards.CARD_TAG, holidayCards.tagOf(card)], priority: 'normal', expires_at: null,
    object_id: objectResult.objectId, mail_type: 'letter', primary_action: 'open', action_required: false,
    ack_required: false, ack_status: null, mail_object_type: 'envelope',
    // By email, where its email is (services/cardEmail): its first try starts once the card is settled, or at its 7 a.m.
    // or on Christmas morning ('scheduled', sent by jobs/cardEmailSend).
    mail_extracted: { card: toEmail && emailToken ? { ...card, email: checked.emailSendAt
      ? { state: 'scheduled', tries: 0, at: now.toISOString(), send_at: checked.emailSendAt }
      : { state: 'sending', tries: 0, at: now.toISOString() } } : card },
    recipient_home_id: null, address_id: null, address_home_id: null, attn_user_id: null, attn_label: null,
    delivery_visibility: null,
    ...(toUserId
      ? { recipient_user_id: toUserId, delivery_target_type: 'user', delivery_target_id: toUserId, recipient_type: 'user',
        recipient_id: toUserId, drawer: 'personal' }
      : { recipient_user_id: null, delivery_target_type: null, delivery_target_id: null, recipient_type: null,
        recipient_id: null, escrow_recipient_contact: toEmail, escrow_status: 'pending',
        escrow_expires_at: escrow.expiresAt, escrow_claim_token_hash: hashClaimToken(escrow.token) }),
  };
  const { data: inserted, error: insertError } = await insertMailWithCompatibility(stored, { delivery });
  let mail = insertError ? null : inserted;
  if (!mail) {
    // With a request ID the card may be stored all the same: by another copy of this send (the database refused this
    // one), or by this one with only its answer lost.
    const found = rowId ? await cardOfRequest(rowId, senderId).catch(() => null) : null;
    if (found && found.object_id === objectResult.objectId) {
      mail = found;
    } else {
      await removeCardObject(objectResult.objectId);
      // None of their free photo or voice cards is left after all: storeCard stores it again, on a bought stamp.
      if (!found && mediaFreeOf > 0 && insertError?.message === 'CARD_MEDIA_FREE_USED') return MEDIA_FREE_USED;
      if (!found) await untie();
      if (insertError?.message === 'CARD_MEDIA_NEEDS_STAMP') {
        return cardMediaNeedsStamp(mediaNeedsStampWords({ limit: checked.freeMedia?.limit || 0, byLink })).refusal;
      }
      if (['STAMPS_REQUIRED', 'STAMP_DAILY_LIMIT'].includes(insertError?.message)) {
        const needsStamp = insertError.message === 'STAMPS_REQUIRED';
        return { status: needsStamp ? 402 : 429, body: {
          code: insertError.message,
          error: needsStamp ? 'You need a digital stamp to send this card.' : STAMP_DAILY_LIMIT_WORDS,
        } };
      }
      if (insertError?.message === 'MAIL_RECIPIENT_UNAVAILABLE') {
        return { status: 403, body: { error: 'This person can’t receive your card.', code: 'CARD_RECIPIENT_UNAVAILABLE' } };
      }
      const answered = found ? await repeatAnswer(found, digest, now) : null;
      if (answered) return answered;
      // Another send to the same person for the same morning was stored first (the database's rule).
      if (insertError?.message === 'CARD_SAME_MORNING') return cardSameMorning(card.to_name, arrival).refusal;
      // ...or another right-away card to them today (the same rule, by day).
      if (insertError?.message === 'CARD_SAME_DAY') return cardSameDay(card.to_name).refusal;
      logger.error('Card not stored', { senderId, error: insertError?.message || null });
      return cardUnavailable();
    }
  }

  // One card a day: two drafts sent at once keep the first, decided before anything answers or emails.
  let settled;
  try {
    settled = await settleCard(mail, senderZone);
  } catch (settleErr) {
    logger.warn('Card not settled', { mailId: mail.id, senderId, error: settleErr.message });
    if (!rowId) {
      // Nothing would find this card again, so it goes and the sender tries again.
      const { data: removed } = await supabaseAdmin.from('Mail').delete().eq('id', mail.id).select('id');
      if (removed?.length) await removeCardObject(objectResult.objectId);
    }
    return cardUnavailable();
  }
  if (settled.outcome === 'gone') {
    await untie();
    return cardDailyLimit();
  }
  if (settled.outcome === 'taken_back') return cardTakenBack(settled.mail);
  mail = settled.mail;

  if (escrow && toEmail && emailToken && !checked.emailSendAt) {
    // Its email goes after the answer (services/cardEmail). One that doesn't go is tried again a moment later, then by
    // jobs/cardEmailSend, and its sender's Sent says so until it goes (holidayCards.emailTrouble). One set for a later
    // 7 a.m. waits for that job.
    const mailId = mail.id;
    (async () => {
      try {
        const row = await cardEmail.cardRow(mailId);
        if (row) await cardEmail.deliver(row, { first: true });
      } catch (emailErr) {
        logger.warn('Card email failed (non-blocking)', { mailId, error: emailErr.message });
      }
    })();
  } else if (escrow && toEmail && !emailToken) {
    // No secret to make its link from (local setups only): one try, as before, with nothing kept.
    const claimLink = escrowClaimLink(mail.id, escrow.token);
    (async () => {
      if (skipForLaunchCut(['mailbox', 'holiday_cards'], 'cardEmail')) return;
      try {
        const sent = await emailService.sendCardWaitingEmail({ toEmail, senderName: checked.senderDisplay, claimLink,
          expiresAt: escrow.expiresAt, sealed: arrival === 'sealed_christmas', timeZone: senderZone });
        if (!sent?.success) logger.warn('Card email not delivered', { mailId: mail.id, error: sent?.error || null });
      } catch (emailErr) {
        logger.warn('Card email failed (non-blocking)', { mailId: mail.id, error: emailErr.message });
      }
    })();
  }

  // Right away: its one notice, who it is from and nothing of the note, after the answer is decided.
  announceRightAwayCard(mail);

  const onList = listSize ? { listSize } : {};
  const withMedia = media ? { withPhoto: Boolean(media.photo), withVoice: Boolean(media.voice), withLive: Boolean(media.live) } : {};
  const travelling = card.travel ? { travelHop: card.travel.hop } : {};
  logMailEvent('holiday_card_sent', mail.id, senderId, { design: design.id, arrival, byEmail: Boolean(toEmail), ...(byLink ? { byLink } : {}), ...onList, ...withMedia, ...travelling });
  logger.info('Christmas card sent', { mailId: mail.id, senderId, arrival, byEmail: Boolean(toEmail), byLink, ...onList });
  // A card passed on (`free`) is counted as card_passed_on by its own route.
  if (!free) {
    recordCardSent(mail.id, { senderId, via: byLink ? 'link' : toEmail ? 'email' : 'person', listSize,
      travels: Boolean(card.travel), postage });
  }
  return { status: 201, body: cardAnswer(mail, now) };
}

/**
 * POST /api/mailbox/cards  { design, message, arrival, to: { user_id } | { email } | { link: true }, request_id? }
 * Send today's card. To a person it comes with their next 7 a.m. mail (sealed until Christmas morning or not) or on
 * Christmas morning, and the sender can take it back until the next 7 a.m. pickup. By email it waits for them (90
 * days, like a letter) and they get an email saying only who it's from: now (now, sealed_christmas), or at the sender's
 * next 7 a.m. (next_morning) or 7 a.m. on Christmas morning (christmas_morning), sent then by jobs/cardEmailSend. By link (launch key card_table) it waits the same
 * way for whoever opens the link first, and no email goes out. Answers 201 { card } (what the sender sees), with
 * { link } by link.
 * A repeat of a send with the same request ID answers from the card it stored: 200 { card }, 409 CARD_TAKEN_BACK once
 * that card was taken back (it never sends again), or 409 CARD_REQUEST_SENT with the card when the content changed. A
 * 503 means the outcome isn't known yet; the same request ID finds it. A repeat by link answers its link again.
 */
router.post('/cards', verifyToken, validate(sendCardSchema), async (req, res) => {
  if (!cardsOn()) return sendCardsOff(res);
  const senderId = req.user.id;
  if (mailStamps.enabled(senderId) && (!req.body.request_id || req.body.use_stamp !== true)) {
    return res.status(409).json({
      error: 'Update Pantopus to send cards with digital stamps.',
      code: 'CARD_UPDATE_REQUIRED',
    });
  }
  const requestId = req.body.request_id ? String(req.body.request_id).toLowerCase() : null;
  const rowId = requestId ? holidayCards.requestRowId(senderId, requestId) : null;
  try {
    const now = new Date();
    const digest = requestId ? cardRequestDigest(req.body) : null;
    // A card this send's request ID stored answers it, unless it lost the day's card to another draft (null: send).
    const earlier = rowId ? await cardOfRequest(rowId, senderId) : null;
    const repeated = earlier ? await repeatAnswer(earlier, digest, now) : null;
    if (repeated) {
      if (repeated.status === 200) announceRightAwayCard(earlier);
      return reply(res, repeated);
    }

    const checked = await checkCard(senderId, req.body, now);
    if (checked.refusal) return reply(res, checked.refusal);
    return reply(res, await storeCard({ senderId, checked, requestId, rowId, digest, now }));
  } catch (err) {
    logger.error('Card send error', { error: err.message, userId: senderId });
    return sendCardUnavailable(res);
  }
});

// ---- A card sent before signing up (featureFlags cardGuestSendEnabled; the founder's request of December 21, 2026) ----
// Someone on a card's public page writes it, signs it with a name they type and gets a link to share themselves. It is
// stored as any card by link is, with no sender account, so every reader already copes with it (a deleted account's
// cards have none either). It takes no stamp, and Pantopus emails and texts nobody for it. What protects the person it
// reaches: no web address, email or phone number in it (holidayCards.guestCanReach), a page that says its sender typed
// their own name, "Report this card" without signing in (which closes it), and the limits here.
const cardGuestSendOn = () => cardTableOn() && cardGuestSendEnabled();
const CARD_GUEST_SEND_LIMIT = { error: 'That’s a lot of cards in one hour. Try again a little later, or sign in to send more now.', code: 'CARD_GUEST_SEND_LIMIT' };
// By network address (a family on one Wi-Fi shares it, and so can many phones of one carrier), and all of them together,
// so a flood can't fill the store. The second counts only cards that were made: refused ones can't use it up for others.
const cardGuestSendNetworkLimiter = rateLimit({ windowMs: 60 * 60 * 1000, max: 60, keyGenerator: (req) => `guest-send:${clientIpKey(req)}`, message: CARD_GUEST_SEND_LIMIT });
const cardGuestSendAllLimiter = rateLimit({ windowMs: 60 * 60 * 1000, max: 1500, skipFailedRequests: true, keyGenerator: () => 'guest-send:all', message: CARD_GUEST_SEND_LIMIT });
const whileCardGuestSendOn = (req, res, next) => (cardGuestSendOn() ? next() : sendCardsOff(res));
// With its sender's own picture on the front (services/guestCardPhoto) a card for another day comes as a form: `card`, the
// same fields as JSON, and `photo`, the file. A picture is read whole and made again here, so those are counted apart too.
const cardGuestPhotoOn = () => cardGuestSendOn() && cardGuestPhotoEnabled() && cardMedia.memoriesOn();
const cardGuestPhotoNetworkLimiter = rateLimit({ windowMs: 60 * 60 * 1000, max: 40, keyGenerator: (req) => `guest-photo:${clientIpKey(req)}`, message: CARD_GUEST_SEND_LIMIT });
// All of them together, only the ones that were made: refused forms can't use it up for others.
const cardGuestPhotoAllLimiter = rateLimit({ windowMs: 60 * 60 * 1000, max: 600, skipFailedRequests: true, keyGenerator: () => 'guest-photo:all', message: CARD_GUEST_SEND_LIMIT });
const guestCardParts = multer({ storage: multer.memoryStorage(), limits: { fileSize: cardMedia.PHOTO.max_bytes, files: 1, fields: 1, parts: 2, fieldSize: 64 * 1024 } }).single('photo');
const isForm = (req) => Boolean(req.is('multipart/form-data'));
const ifForm = (step) => (req, res, next) => (isForm(req) ? step(req, res, next) : next());
function guestCardForm(req, res, next) {
  const wrong = () => res.status(400).json({ error: 'Your picture didn’t come through. Add it again.', code: 'CARD_MEDIA_INVALID' });
  if (!cardGuestPhotoOn()) {
    return res.status(403).json({ error: 'Your own picture can’t go on a card right now. Pick one of ours to send it.', code: 'CARD_MEDIA_OFF' });
  }
  return guestCardParts(req, res, (error) => {
    if (error) return error.code === 'LIMIT_FILE_SIZE' ? cardMediaTooLarge(res, 'photo') : wrong();
    try {
      req.body = JSON.parse(req.body?.card);
    } catch {
      return wrong();
    }
    // The page sends the JPEG it drew; anything else is refused before it's decoded.
    return req.body && typeof req.body === 'object' && guestCardPhoto.isPlainJpeg(req.file?.buffer) ? next() : wrong();
  });
}
const guestCardSchema = Joi.object({
  design: Joi.string().max(64).required(),
  message: Joi.string().allow('').max(4000).required(),
  from_name: Joi.string().allow('').max(400).required(),
  to_name: Joi.string().allow('', null).max(400),
  signature: CARD_SIGNATURE_FIELD,
  // The visitor's own clock, for the last day cards can go; Pacific when it isn't a zone we know.
  time_zone: Joi.string().allow('', null).max(64),
  // A card for another day (services/cardOccasions), and whether it stays sealed until that day where its reader is: yes
  // unless told not to, while the day hasn't come where its sender is. `opens_day`: the day its sender chose, where they may.
  occasion: Joi.string().allow('', null).max(40),
  seal: Joi.boolean().allow(null),
  opens_day: Joi.string().pattern(/^\d{4}-\d{2}-\d{2}$/).allow('', null),
  // "We've moved": the new address, as typed. It is kept with the note, in the card's private copy alone.
  new_address: Joi.string().allow('', null).max(1000),
  // A card for any occasion: what it's for, in its sender's words. Kept the same way.
  own_words: Joi.string().allow('', null).max(400),
  // A red envelope: which blessing stands at the head of the note (cardOccasions `blessings`).
  blessing: Joi.string().allow('', null).max(40),
  // Its sender's own picture on the front (guestCardForm): the frame, and the line under it.
  front: CARD_FRONT_FIELD,
  request_id: Joi.string().uuid().required(),
  // The browser's random counting id (packages/api funnel): counts only.
  anon_id: Joi.string().allow('', null).pattern(/^[A-Za-z0-9_-]+$/).max(64),
});
// What its sender wrote on it: never in a log, whatever is wrong with it.
const GUEST_CARD_WORDS = ['message', 'from_name', 'to_name', 'new_address', 'own_words', 'caption'];
const guestZone = (zone) => {
  try { return zone && Intl.DateTimeFormat('en-US', { timeZone: zone }) ? zone : mailDelivery.FALLBACK_TIME_ZONE; } catch { return mailDelivery.FALLBACK_TIME_ZONE; }
};

/**
 * What a guest card must pass, in words for its page: { refusal }, or { design, message, fromName, toName, signature },
 * and for another day's card its { occasion, sealedDay, sealedUntil } (by its sender's clock; null when it isn't sealed),
 * { address }, { ownWords }, { blessing } and, when its front is its sender's own picture, { front }. `photo`: a picture came with it.
 */
function checkGuestCard(body, now, { photo = false } = {}) {
  const refuse = refuseCard;
  const zone = guestZone(body.time_zone);
  const occasion = body.occasion ? cardOccasions.occasions().find((o) => o.kind === body.occasion) : null;
  if (body.occasion && !occasion) return refuse(410, 'Those cards aren’t open right now.', 'CARDS_CLOSED');
  const thankYou = cardImprovementsOn() && holidayCards.isThankYouDesign(body.design);
  const own = Boolean(occasion) && occasion.photo !== false && holidayCards.isEverydayPhotoDesign(body.design);
  if (own !== photo) return refuse(400, 'Your picture didn’t come through. Add it again.', 'CARD_MEDIA_INVALID');
  const design = own ? holidayCards.ownPictureDesign(occasion) : occasion ? holidayCards.occasionDesign(occasion, body.design)
    : thankYou ? holidayCards.designOf(body.design) : holidayCards.pickableDesign(body.design);
  if (!design) return refuse(400, 'Pick one of the cards.', 'CARD_DESIGN_UNKNOWN');
  if (occasion) {
    const days = cardOccasions.sendingWindow(occasion, zone, now);
    if (days !== 'open') {
      const them = occasion.plural.charAt(0).toUpperCase() + occasion.plural.slice(1);
      return refuse(410, days === 'after' ? `${them} are done for this year.` : `${them} aren’t open yet.`, 'CARDS_CLOSED');
    }
  } else if (thankYou ? holidayCards.thankYouSendable(design.id, zone, now) !== 'open' : !holidayCards.seasonOpen(zone, now)) {
    return refuse(410, thankYou ? 'Thank-you cards aren’t open right now.' : 'Christmas cards are done for this year.', 'CARDS_CLOSED');
  }
  const message = cardNote(holidayCards.seenText(body.message));
  if (!message) return refuse(400, 'Write a few words on the back of the card.', 'CARD_MESSAGE_EMPTY');
  if ([...message].length > holidayCards.MESSAGE_LIMIT) {
    return refuse(400, `Keep the note to ${holidayCards.MESSAGE_LIMIT} letters.`, 'CARD_MESSAGE_TOO_LONG');
  }
  const from = holidayCards.cleanToName(holidayCards.seenText(body.from_name));
  if (from.refusal) return refuse(400, `Keep your name to ${holidayCards.TO_NAME_LIMIT} letters.`, 'CARD_FROM_NAME_TOO_LONG');
  if (!from.name) return refuse(400, 'Add your name, so they know who it’s from.', 'CARD_FROM_NAME_EMPTY');
  const to = holidayCards.cleanToName(holidayCards.seenText(body.to_name));
  if (to.refusal) return refuse(400, `Keep the name on the envelope to ${holidayCards.TO_NAME_LIMIT} letters.`, 'CARD_TO_NAME_TOO_LONG');
  const moved = occasion?.address ? cardOccasions.cleanAddress(holidayCards.seenText(body.new_address)) : { address: null };
  if (moved.refusal) {
    return refuse(400, `Keep the address to ${cardOccasions.ADDRESS_LINES} short lines.`, moved.refusal);
  }
  const said = occasion?.own_words ? cardOccasions.cleanOwnWords(holidayCards.seenText(body.own_words), occasion.own_words) : { words: null };
  if (said.refusal) return refuse(400, `Say what it’s for in ${occasion.own_words} letters or fewer.`, said.refusal);
  const blessing = occasion?.blessings ? body.blessing || null : null;
  if (occasion?.blessings && !occasion.blessings[design.new_year]?.includes(blessing)) return refuse(400, 'Pick a blessing for it.', 'CARD_BLESSING_UNKNOWN');
  const framed = own ? holidayCards.cleanFront({ ...body.front, caption: holidayCards.seenText(body.front?.caption) }, { plain: true }) : { front: null };
  if (framed.refusal) {
    return refuse(400, framed.refusal === 'CARD_FRONT_CAPTION_TOO_LONG' ? 'Keep the line under your picture a little shorter.' : 'Pick one of the frames.', framed.refusal);
  }
  if ([message, from.name, to.name, moved.address, said.words, framed.front?.caption].some(holidayCards.guestCanReach)) {
    return refuse(400, 'Leave out web addresses, emails and phone numbers. To add one, sign in and send your card from there.', 'CARD_GUEST_NO_LINKS');
  }
  const signed = holidayCards.cleanSignature(body.signature);
  if (signed.refusal) return refuse(400, 'Your signature didn’t come through. Sign again, or leave your name typed.', signed.refusal);
  // Printed as it was typed ("Aunt Lin", "Your neighbors"): a no-break space holds the words together where the apps
  // shorten a member's full name to the first ("Ana Reyes" is signed Ana).
  const sealed = occasion ? cardOccasions.sealedDay(occasion, { seal: body.seal, day: body.opens_day, own: design.sealed_day }, zone, now) : { day: null };
  if (sealed.refusal) {
    return refuse(400, sealed.refusal === 'CARD_DAY_TOO_FAR' ? `Pick a day in the next ${occasion.pick_days} days.` : 'Pick the day again.', sealed.refusal);
  }
  return { design, message, fromName: from.name.replace(/ /g, '\u00a0'), toName: to.name, signature: signed.signature, front: framed.front,
    occasion, address: moved.address, ownWords: said.words, blessing, sealedDay: sealed.day, sealedUntil: sealed.day && cardOccasions.dayOpens(sealed.day, zone, occasion.sealed_hour) };
}

const guestCardAnswer = (mail, now) => ({ card: holidayCards.sentSummary(mail, now),
  link: cardEmail.guestCardLink(holidayCards.guestLinkCode(mail.id)), keep: holidayCards.guestKeepToken(mail.id) });

/**
 * POST /api/mailbox/cards/guest  { design, message, from_name, to_name?, signature?, time_zone?, occasion?, seal?, opens_day?,
 * new_address?, own_words?, blessing?, request_id }, or a form of `card` (the same as JSON, with `design` "photo-card" and `front`) and `photo`.
 * Public (no sign-in). Makes a card by link signed with the name its sender typed: 201 { card, link, keep }. `keep` is
 * its sender's alone, to take it back. A repeat with the same request ID answers the card it made (200), or 409 when
 * what it says changed. With `occasion` ("new_year", "birthday"), one of that day's cards: sealed until its day unless `seal`
 * is false, or until `opens_day` where its sender chooses the day (services/cardOccasions). It waits 90 days from the day
 * it opens.
 */
router.post('/cards/guest', whileCardGuestSendOn, cardGuestSendNetworkLimiter, cardGuestSendAllLimiter,
  ifForm(cardGuestPhotoNetworkLimiter), ifForm(cardGuestPhotoAllLimiter), ifForm(guestCardForm), validate(guestCardSchema, { hide: GUEST_CARD_WORDS }), async (req, res) => {
  res.set('Cache-Control', 'private, no-store');
  const now = new Date();
  const checked = checkGuestCard(req.body, now, { photo: Boolean(req.file) });
  if (checked.refusal) return reply(res, checked.refusal);
  const { design, message, fromName, toName, signature, occasion, address, ownWords, blessing, sealedDay, sealedUntil, front } = checked;
  const requestId = String(req.body.request_id).toLowerCase();
  const rowId = holidayCards.requestRowId('guest', requestId);
  const code = holidayCards.guestLinkCode(rowId);
  const digest = holidayCards.requestDigest({ design: design.id, message, arrival: 'now', toEmail: 'link', signature, toName: `${toName}\n${fromName}`,
    ...(front ? { media: { photo: [guestCardPhoto.hashOf(req.file.buffer), null], voice: null }, front } : {}),
    // As asked, not as decided: the same send tried again after midnight is still the same card.
    ...(occasion ? { occasion: occasion.kind, sealed: req.body.seal !== false, opensDay: occasion.pick_days ? req.body.opens_day || null : null, address, ownWords, blessing } : {}) });
  let objectId = null;
  try {
    if (!code) throw new Error('no card link secret');
    const earlier = async () => {
      const { data, error } = await supabaseAdmin.from('Mail').select(CARD_REQUEST_SELECT).eq('id', rowId).maybeSingle();
      if (error) throw new Error(error.message);
      if (!data) return null;
      if (data.escrow_status === 'withdrawn') return cardTakenBack(data);
      return cardRequestOf(data)?.digest === digest
        ? { status: 200, body: guestCardAnswer(data, now) }
        : { status: 409, body: { error: 'You’ve already made this card.', code: 'CARD_REQUEST_SENT' } };
    };
    const repeated = await earlier();
    if (repeated) return reply(res, repeated);

    // Its picture, cleaned and stored before the card, so no card ever points at one that isn't there.
    let photo = null;
    if (front) {
      const clean = await cardMedia.cardPhoto(req.file.buffer, req.file.mimetype);
      if (!holidayCards.photoCardShape(clean.width, clean.height)) {
        return res.status(400).json({ error: 'Your picture didn’t come through. Add it again.', code: 'CARD_PHOTO_SHAPE' });
      }
      photo = await guestCardPhoto.store(rowId, clean);
    }

    const card = {
      design: design.id, caption: design.caption, holiday: occasion ? occasion.kind : holidayCards.SEASON.holiday,
      year: occasion?.year ? occasion.year
        : occasion && sealedDay ? Number(sealedDay.slice(0, 4))
        : occasion || holidayCards.kindOf(design.id) ? Number(mailDelivery.localDate(now, guestZone(req.body.time_zone)).slice(0, 4)) : holidayCards.SEASON.year,
      arrival: 'now', sealed_until: sealedUntil, take_back_until: null, by_link: true, guest: true, to_name: toName || null,
      ...(occasion ? { occasion: occasion.kind, ...(sealedDay ? { sealed_day: sealedDay, sealed_hour: occasion.sealed_hour } : {}) } : {}),
      request: { id: requestId, digest, settled_at: now.toISOString() },
    };
    // The note and signature live only in the card's private copy, as every card's do.
    ({ objectId } = await createMailObject({ senderId: null, objectPayload: {
      version: 'mailjson_v1', objectFormat: 'plain_text', mimeType: 'text/plain',
      envelope: { type: 'letter', subject: holidayCards.subjectOf(card), attachments: [] },
      recipient: { mode: 'contact' },
      body: { content: message, payload: { card, ...(signature ? { signature } : {}), ...(address ? { new_address: address } : {}),
        ...(ownWords ? { own_words: ownWords } : {}), ...(blessing ? { blessing } : {}),
        ...(photo ? { media: { photo, voice: null }, front } : {}) } },
      createdAt: now.toISOString(),
    } }));
    const { data: mail, error } = await insertMailWithCompatibility({
      id: rowId, sender_user_id: null, sender_entity_id: null, sender_display: fromName, sender_trust: 'unknown',
      sender_business_name: null, sender_address: null,
      type: 'letter', subject: holidayCards.subjectOf(card), display_title: holidayCards.subjectOf(card), content: '', content_excerpt: '',
      preview_text: null, attachments: [], payout_amount: null, category: holidayCards.CARD_TAG,
      tags: [holidayCards.CARD_TAG, holidayCards.tagOf(card)], priority: 'normal', expires_at: null,
      object_id: objectId, mail_type: 'letter', primary_action: 'open', action_required: false,
      ack_required: false, ack_status: null, mail_object_type: 'envelope', mail_extracted: { card },
      recipient_user_id: null, recipient_home_id: null, delivery_target_type: null, delivery_target_id: null,
      recipient_type: null, recipient_id: null, address_id: null, address_home_id: null, attn_user_id: null, attn_label: null,
      delivery_visibility: null, escrow_recipient_contact: null, escrow_status: 'pending',
      // From the day it opens, so one sealed for weeks can be read as long as any other.
      escrow_expires_at: new Date((sealedUntil ? Date.parse(sealedUntil) : now.getTime()) + ESCROW_EXPIRY_DAYS * 24 * 60 * 60 * 1000).toISOString(),
      escrow_claim_token_hash: hashClaimToken(code),
    }, { delivery: { delivered_at: now.toISOString(), special_delivery: false } });
    if (error || !mail) {
      await removeCardObject(objectId);
      // Another copy of this send (a double tap) stored it first.
      const stored = await earlier();
      if (stored) return reply(res, stored);
      throw new Error(error?.message || 'not stored');
    }
    logger.info('Guest card made', { mailId: mail.id, design: design.id });
    void recordFunnelEvent('card_sent', { anonId: req.body.anon_id || null,
      meta: { via: 'link', list_size: 1, stamp: 'none', travels: false, guest: true,
        ...(occasion ? { occasion: occasion.kind, sealed: Boolean(sealedUntil), ...(occasion.address ? { address: Boolean(address) } : {}),
          ...(occasion.own_words ? { own_words: Boolean(ownWords) } : {}) } : {}),
        ...(photo ? { own_photo: true } : {}) } });
    return res.status(201).json(guestCardAnswer(mail, now));
  } catch (err) {
    // A picture that can't be read, in the words its page shows (cardMedia.cardPhoto).
    if (err.refusal) return res.status(err.status).json({ error: err.message, code: err.code });
    logger.error('Guest card error', { error: err.message });
    return res.status(503).json({ error: 'Couldn’t make your card just now. Try again in a moment.', code: 'CARD_UNAVAILABLE' });
  }
});

/**
 * POST /api/mailbox/cards/guest/:id/take-back  { keep }
 * Its sender takes a guest card back, from the browser that made it, until someone saves it to a mailbox.
 */
router.post('/cards/guest/:id/take-back', cardGuestSendNetworkLimiter, validate(Joi.object({ keep: Joi.string().max(256).required() })), async (req, res) => {
  const { id } = req.params;
  const keep = UUID_REGEX.test(id) ? holidayCards.guestKeepToken(id) : '';
  if (!keep || !mailClaimCode.timingSafeTokenCompare(keep, req.body.keep)) {
    return res.status(404).json({ error: 'This card isn’t here any more.', code: 'CARD_NOT_FOUND' });
  }
  try {
    const { data, error } = await supabaseAdmin.from('Mail').update({ escrow_status: 'withdrawn' })
      .eq('id', id).eq('escrow_status', 'pending').contains('mail_extracted', { card: { guest: true } }).select('id, object_id, mail_extracted');
    if (error) throw new Error(error.message);
    if (data?.length) {
      if (guestCardPhoto.isOn(data[0])) void guestCardPhoto.remove(data[0]);
      void recordFunnelEvent('card_taken_back', { meta: { via: 'link', guest: true, ...cardOccasionMeta(data[0]) } });
      return res.json({ taken_back: true });
    }
    // Its link is dead already (taken back before, reported, or past its 90 days), which is what was asked for. A card
    // someone saved to their mailbox is theirs.
    const { data: now, error: readError } = await supabaseAdmin.from('Mail').select('escrow_status').eq('id', id).maybeSingle();
    if (readError) throw new Error(readError.message);
    if (['withdrawn', 'expired'].includes(now?.escrow_status)) return res.json({ taken_back: true });
    if (!now) return res.status(404).json({ error: 'This card isn’t here any more.', code: 'CARD_NOT_FOUND' });
    return res.status(409).json({ error: 'Someone already saved this card to their mailbox, so it can’t be taken back.', code: 'CARD_ALREADY_SENT' });
  } catch (err) {
    logger.error('Guest card take-back error', { error: err.message, mailId: id });
    return res.status(503).json({ error: 'Couldn’t take your card back just now. Try again in a moment.', code: 'CARD_UNAVAILABLE' });
  }
});

// What Look it over shows of a card that passed checkCard: the card as it will lie in their Mailbox, when it comes and
// opens, and by email or link the words and page they get (POST /cards/preview; a list's look shows its first card).
async function cardLook(senderId, checked, now) {
  const { message, signature, media, arrival, toEmail, card, zone, senderDisplay, delivery } = checked;
  const sealed = arrival === 'sealed_christmas';
  const arrivesOn = card.arrives_on || null;
  const opensOn = card.sealed_until ? mailDelivery.localDate(new Date(card.sealed_until), zone) : null;
  let linkPage = null;
  const byLink = Boolean(card.by_link);
  if (toEmail || byLink) {
    const { senderName, senderVerified } = await claimPagePerson(senderId, senderDisplay);
    linkPage = { sender_name: senderName, sender_verified: senderVerified, sealed, sent_to: byLink ? '' : maskContact(toEmail),
      sent_on: now.toISOString(), front: cardLinkFront({ ...card, arrival }, sealed), ...(byLink ? { by_link: true } : {}),
      // The name on a link's envelope, as its page will show it (the card round).
      ...(cardImprovementsOn() && guestEnvelopeName(card) ? { to_name: guestEnvelopeName(card) } : {}),
      // Whether they can open it before signing up (the card round; absent while it is off).
      ...(cardImprovementsOn() ? { guest_open: cardTableOn() && cardGuestOpenEnabled() } : {}) };
  }
  return {
    piece: {
      id: 'preview', kind: 'letter', type: 'letter', mail_object_type: 'envelope', sender_display: senderDisplay,
      sender_trust: 'pantopus_user', sender_business_name: null, subject: holidayCards.subjectOf(card), content: message,
      created_at: now.toISOString(), delivered_at: toEmail || byLink ? null : delivery.delivered_at,
      postmark: { town: null, date: mailDelivery.localDate(now, zone) },
      // Their own signature, photo and voice show here as their own note does, sealed or not, never covered; the photo
      // and voice open through GET /cards/media/:fileId.
      card: { ...holidayCards.cardView({ mail_extracted: { card } }, now), signature: signature || null,
        ...holidayCards.mediaView({ card_media: media ? { ...media, ...(checked.front ? { front: checked.front } : {}) } : null,
          card_photo_covered: false }, false),
        // A card that travels (card_travel): its first postmark, the town it starts in, as the envelope will carry it.
        ...(card.travel ? { travel: cardTravel.previewView(card.travel) } : {}) },
    },
    arrives_on: arrivesOn,
    opens_on: opensOn,
    sealed_days: arrivesOn && opensOn ? holidayCards.daysBetween(arrivesOn, opensOn) : null,
    take_back_until: card.take_back_until,
    email: toEmail
      ? emailService.cardWaitingEmailContent({ senderName: senderDisplay, expiresAt: checked.escrowExpiresAt, sealed,
        design: card.design, timeZone: checked.senderZone })
      : null,
    // By email, set to go at the sender's 7 a.m. or on Christmas morning: when (null: it goes as it's sealed).
    email_send_at: toEmail ? checked.emailSendAt || null : null,
    link_page: linkPage,
  };
}

/**
 * POST /api/mailbox/cards/preview  (the body of POST /cards)
 * "Look it over": exactly what the other person will see, before the card is sent. It runs every check the send runs
 * (checkCard), with the same refusals, and stores, sends and records nothing. `piece` is the card as it will lie in their
 * Mailbox (named and postmarked by the same lookups, dated by their clock); by email, `email` holds the words the real
 * email uses and `link_page` what its link's page shows; by link, `link_page` too. Never their time zone, address or ids. A draft whose request ID
 * already sent its card answers 409 CARD_REQUEST_SENT with that card, or CARD_TAKEN_BACK, instead of today's limit.
 */
router.post('/cards/preview', verifyToken, validate(sendCardSchema), async (req, res) => {
  if (!cardsOn()) return sendCardsOff(res);
  const senderId = req.user.id;
  try {
    const now = new Date();
    const earlier = req.body.request_id
      ? await cardOfRequest(holidayCards.requestRowId(senderId, req.body.request_id), senderId) : null;
    if (earlier) {
      const { outcome, mail: stored } = await requestOutcome(earlier);
      if (outcome === 'taken_back') return reply(res, cardTakenBack(stored));
      if (outcome === 'sent') return reply(res, cardRequestSent(stored, now));
    }
    const checked = await checkCard(senderId, req.body, now);
    if (checked.refusal) return reply(res, checked.refusal);
    return res.json(await cardLook(senderId, checked, now));
  } catch (err) {
    logger.error('Card preview error', { error: err.message, userId: senderId });
    return res.status(503).json({ error: 'Couldn’t show you the card just now. Try again in a moment.', code: 'CARD_UNAVAILABLE' });
  }
});

// ---- One card to a list (digital stamps on) ----
// Each person or address on a list gets a card of their own, checked, stored, charged and taken back exactly as if it
// went alone, under its own request ID, so a repeat of the list never sends anyone a second card or costs a second
// stamp. Nobody on it sees who else got one.

// The list's one choice of arrival in each card's own words: a person has no "now" (the next morning). For older apps an
// address has no morning mail (its email goes now) and no Christmas morning (sealed until Christmas instead); apps that
// send `emails_keep_arrival` keep the list's choice for an address too, its email going at the sender's 7 a.m.
function listArrival(arrival, byEmail, keepForEmail = false) {
  if (byEmail && keepForEmail) return arrival;
  if (byEmail) return { next_morning: 'now', christmas_morning: 'sealed_christmas' }[arrival] || arrival;
  return arrival === 'now' ? 'next_morning' : arrival;
}

// A card's own photo and voice go on a card to one person: each is tied to one card (services/holidayCardMedia). A
// list's answer while the card round is off (cardImprovementsOn); on, they go on every card of the list.
const cardMediaOnePerson = () => ({ status: 400, body: { code: 'CARD_MEDIA_ONE_PERSON',
  error: 'A photo or voice greeting goes on a card to one person. Send this card on its own, or remove them.' } });

// A single send's check of an address (sendCardSchema), run on a list card by card.
const cardEmailSchema = Joi.string().email().max(320);

// Run `fn` over `items`, `size` at a time.
async function inGroups(items, size, fn) {
  for (let i = 0; i < items.length; i += size) await Promise.all(items.slice(i, i + size).map(fn));
}

/**
 * Every check of a list (POST /cards/batch and its look): the sender's once, then each card's as if it went alone,
 * people four at a time and addresses one by one in list order, so the email limits count the addresses before them,
 * and last the 50 cards in 24 hours, as the database counts them, so cards past it neither go nor count for stamps.
 * A card an earlier try of its request ID stored answers from what became of it. Answers { refusal } for the whole
 * list, or { items } in list order, each { requestId, rowId, digest } with `checked` (ready to store) or `answer`
 * ({ status, body }: sent before, taken back, or refused). While the card round is on, the list's photo and voice go
 * on every card: `mediaFiles` are their files (none without them) and `freeMedia` the sender's free photo or voice
 * cards ({ limit, remaining }, or absent).
 */
async function checkCardList(senderId, body, now) {
  // Each card carries the list's photo and voice (the card round), so its request ID stands for a card with them.
  const listMedia = cardImprovementsOn() ? Object.fromEntries(['photo', 'photo_alt', 'photo_live', 'voice', 'front']
    .filter((field) => body[field]).map((field) => [field, body[field]])) : {};
  const items = body.recipients.map(({ to, request_id: id }) => {
    const single = { design: body.design, message: body.message,
      arrival: listArrival(body.arrival, Boolean(to.email), body.emails_keep_arrival === true), to,
      signature: body.signature, ...listMedia, ...(body.travel === true ? { travel: true } : {}) };
    const requestId = String(id).toLowerCase();
    return { requestId, rowId: holidayCards.requestRowId(senderId, requestId), single, digest: cardRequestDigest(single) };
  });
  const from = await checkCardSender(senderId, body, now,
    cardImprovementsOn() ? { listRowIds: items.map((item) => item.rowId) } : {});
  if (from.refusal) return from;
  const checkOne = async (item, earlierAddresses) => {
    try {
      if (item.single.to.email && cardEmailSchema.validate(item.single.to.email).error) {
        item.answer = refuseCard(400, 'That email address doesn’t look right.', 'CARD_EMAIL_INVALID').refusal;
        return;
      }
      const earlier = await cardOfRequest(item.rowId, senderId);
      const repeated = earlier ? await repeatAnswer(earlier, item.digest, now) : null;
      if (repeated) {
        item.answer = repeated;
        return;
      }
      const checked = await checkCardRecipient(senderId, item.single, now, from, { earlierAddresses, ownRowId: item.rowId });
      if (checked.refusal) item.answer = checked.refusal;
      else item.checked = checked;
    } catch (err) {
      logger.warn('Card on a list not checked', { senderId, error: err.message });
      item.answer = cardUnavailable();
    }
  };
  await inGroups(items.filter((item) => !item.single.to.email), 4, (item) => checkOne(item));
  const addresses = [];
  for (const item of items.filter((i) => i.single.to.email)) {
    await checkOne(item, addresses);
    if (item.checked) addresses.push(item.checked.toEmail);
  }
  let room = Math.max(0, mailStamps.CARDS_PER_DAY - await mailStamps.cardsInLastDay(senderId));
  for (const item of items.filter((i) => i.checked)) {
    if (room > 0) {
      room -= 1;
    } else {
      item.answer = { status: 429, body: { error: STAMP_DAILY_LIMIT_WORDS, code: 'STAMP_DAILY_LIMIT' } };
      delete item.checked;
    }
  }
  return { items, mediaFiles: from.mediaFiles || [], ...freeMediaOf(from) };
}

/**
 * A list with a photo or voice (the card round): how many of its `ready` cards can go on the sender's free photo or
 * voice cards, the first ones on the list, and whether the rest have the bought stamps they need. Answers { free }, or
 * { refusal }: 402 CARD_MEDIA_NEEDS_STAMP with `needed_paid` (the bought stamps the list needs) and
 * `free_media_remaining`, and nothing is sent. { free: 0 } for a list without them.
 */
function listMediaStamps(list, ready, stamps) {
  if (!list.mediaFiles.length || !ready.length) return { free: 0 };
  const remaining = list.freeMedia?.remaining || 0;
  const free = Math.min(ready.length, remaining);
  const paid = ready.length - free;
  if (paid <= (Number(stamps.paid_remaining) || 0)) return { free };
  return cardMediaNeedsStamp(
    mediaNeedsStampWords({ limit: list.freeMedia?.limit || 0, cards: ready.length, free, paid }),
    { needed_paid: paid, free_media_remaining: remaining });
}

// One card's line in a list's answer: sent now, sent by an earlier try of the list, or not sent and why.
function listLine({ requestId, answer }) {
  const { status, body } = answer;
  if (status === 201) return { request_id: requestId, status: 'sent', card: body.card };
  if (status === 200 || body.code === 'CARD_REQUEST_SENT') return { request_id: requestId, status: 'already_sent', card: body.card };
  return { request_id: requestId, status: 'not_sent', error: body.error, code: body.code };
}

/**
 * POST /api/mailbox/cards/batch/preview  (the body of POST /cards/batch)
 * Look it over for a list: every check its send runs, storing and sending nothing. The card as the first person who
 * can get it will see it (the fields of POST /cards/preview; none when nobody can), and for each card, in list order,
 * what sending would do: { request_id, status: 'ready', to_name, by_email, arrival, arrives_on, opens_on }, 'already_sent'
 * with its `card`, or 'refused' with `error` and `code` (also those past 50 cards in 24 hours). `stamps` is the balance
 * and `needed` the stamps the ready cards take. With a photo or voice (the card round; off, 400 CARD_MEDIA_ONE_PERSON):
 * 402 CARD_MEDIA_NEEDS_STAMP when the ready cards need more bought stamps than are left (listMediaStamps).
 */
router.post('/cards/batch/preview', verifyToken, validate(cardListSchema), async (req, res) => {
  if (!cardsOn()) return sendCardsOff(res);
  const senderId = req.user.id;
  // Without digital stamps it's one card a day: there's no list.
  if (!mailStamps.enabled(senderId)) return sendCardsOff(res);
  if (!cardImprovementsOn() && (req.body.photo || req.body.voice)) return reply(res, cardMediaOnePerson());
  try {
    const now = new Date();
    const list = await checkCardList(senderId, req.body, now);
    if (list.refusal) return reply(res, list.refusal);
    const stamps = await mailStamps.balance(senderId);
    const short = listMediaStamps(list, list.items.filter((item) => item.checked), stamps);
    if (short.refusal) return reply(res, short.refusal);
    const recipients = list.items.map((item) => {
      if (!item.checked) {
        const line = listLine(item);
        return line.status === 'not_sent' ? { ...line, status: 'refused' } : line;
      }
      const { card, zone, toEmail, emailSendAt } = item.checked;
      return { request_id: item.requestId, status: 'ready', to_name: card.to_name, by_email: Boolean(toEmail), arrival: card.arrival,
        // By email, set to go at the sender's 7 a.m. or on Christmas morning: when (absent: it goes now).
        ...(emailSendAt ? { email_send_at: emailSendAt } : {}),
        arrives_on: card.arrives_on || null,
        opens_on: card.sealed_until ? mailDelivery.localDate(new Date(card.sealed_until), zone) : null };
    });
    const first = list.items.find((item) => item.checked);
    return res.json({
      ...(first ? await cardLook(senderId, first.checked, now) : {}),
      recipients,
      stamps,
      needed: recipients.filter((line) => line.status === 'ready').length,
    });
  } catch (err) {
    logger.error('Card list preview error', { error: err.message, userId: senderId });
    return res.status(503).json({ error: 'Couldn’t show you the card just now. Try again in a moment.', code: 'CARD_UNAVAILABLE' });
  }
});

/**
 * POST /api/mailbox/cards/batch
 *   { design, message, arrival, use_stamp: true, recipients: [{ to: { user_id } | { email }, request_id }], emails_keep_arrival? }
 * Send one card to up to 20 people or addresses at once (digital stamps on): each gets a card of its own with the same
 * picture and note, and the list's choice of arrival in its own words (listArrival). When the cards that can go need
 * more stamps than are left, nothing is sent: 402 STAMPS_REQUIRED with `needed` and `available`. Otherwise 200
 * { results, stamps }: for each card, in list order, { request_id, status: 'sent' | 'already_sent', card } or
 * { request_id, status: 'not_sent', error, code }, and the balance after. A card that didn't go used no stamp; sending
 * the list again with the same request IDs sends only those (the others answer 'already_sent').
 * While the card round is on the list also takes { photo, photo_alt, photo_live, voice }, which go on every card (off:
 * 400 CARD_MEDIA_ONE_PERSON). The first cards go on the sender's free photo or voice cards and the rest each spend a
 * bought stamp; short of those, nothing is sent: 402 CARD_MEDIA_NEEDS_STAMP (listMediaStamps). The list sent again, its
 * rest, or an address corrected under a new request ID carries the same photo and voice.
 */
router.post('/cards/batch', verifyToken, validate(cardListSchema), async (req, res) => {
  if (!cardsOn()) return sendCardsOff(res);
  const senderId = req.user.id;
  if (!mailStamps.enabled(senderId)) return sendCardsOff(res);
  if (!cardImprovementsOn() && (req.body.photo || req.body.voice)) return reply(res, cardMediaOnePerson());
  try {
    const now = new Date();
    const list = await checkCardList(senderId, req.body, now);
    if (list.refusal) return reply(res, list.refusal);
    const ready = list.items.filter((item) => item.checked);
    const stamps = await mailStamps.balance(senderId);
    if (ready.length > stamps.available) {
      return res.status(402).json({
        error: `These cards need ${ready.length} ${ready.length === 1 ? 'stamp' : 'stamps'}. You have ${stamps.available}.`,
        code: 'STAMPS_REQUIRED', needed: ready.length, available: stamps.available,
      });
    }
    const short = listMediaStamps(list, ready, stamps);
    if (short.refusal) return reply(res, short.refusal);
    // The list's photo and voice are tied to every card about to be stored, before any is (services/holidayCardMedia).
    const tied = list.mediaFiles.length > 0 && ready.length > 0;
    const readyIds = ready.map((item) => item.rowId);
    if (tied) {
      try {
        await cardMedia.bindList(readyIds, list.mediaFiles, { listRowIds: list.items.map((item) => item.rowId) });
      } catch (bindErr) {
        if (bindErr.refusal) return res.status(bindErr.status).json({ error: bindErr.message, code: bindErr.code });
        logger.warn('Card list media not tied', { senderId, error: bindErr.message });
        return sendCardUnavailable(res);
      }
    }
    const freeOnes = new Set(readyIds.slice(0, short.free));
    await inGroups(ready, 4, async (item) => {
      try {
        item.answer = await storeCard({ senderId, checked: item.checked, requestId: item.requestId, rowId: item.rowId,
          digest: item.digest, now, listSize: list.items.length,
          ...(tied ? { tied: true, mediaFree: freeOnes.has(item.rowId) } : {}) });
      } catch (err) {
        logger.warn('Card on a list not sent', { senderId, error: err.message });
        item.answer = cardUnavailable();
      }
    });
    // A card that wasn't stored after all loses its tie, so the file is on the list's stored cards alone.
    if (tied) await cardMedia.unbindList(readyIds.filter((id, i) => ready[i].answer?.status !== 201), list.mediaFiles);
    return res.json({ results: list.items.map(listLine), stamps: await mailStamps.balance(senderId).catch(() => null) });
  } catch (err) {
    logger.error('Card list send error', { error: err.message, userId: senderId });
    return sendCardUnavailable(res);
  }
});

// Why a card by email or link never reached anyone, as take-back and its link say it.
const cardReturnedWords = (mail) => (holidayCards.isByLink(mail)
  ? 'Nobody saved it to a mailbox in 90 days.' : 'They didn’t save it to a mailbox in 90 days.');

/**
 * GET /api/mailbox/cards/:id/link
 * A card by link's link again, for its sender while it waits ("Copy link again"). Otherwise 409 with what happened, in
 * take-back's words. If the server's secret has changed since it was sent, the old link can't be made again: 409, and
 * they take it back and send it again.
 */
router.get('/cards/:id/link', verifyToken, async (req, res) => {
  if (!sentOn()) return sendCardsOff(res);
  const senderId = req.user.id;
  const { id } = req.params;
  const notHere = () => res.status(404).json({ error: 'This card isn’t here any more.', code: 'CARD_NOT_FOUND' });
  if (!UUID_REGEX.test(id)) return notHere();
  try {
    const { data: mail, error } = await supabaseAdmin.from('Mail')
      .select('id, sender_user_id, created_at, delivered_at, escrow_status, escrow_expires_at, escrow_claim_token_hash, mail_extracted')
      .eq('id', id).maybeSingle();
    if (error) throw new Error(error.message);
    if (!mail || String(mail.sender_user_id) !== String(senderId) || !holidayCards.isByLink(mail)) return notHere();
    if (mail.escrow_status === 'withdrawn') return res.status(409).json({ error: 'You took this card back.', code: 'CARD_TAKEN_BACK' });
    const status = holidayCards.sentStatus(mail, new Date());
    if (status === 'expired') return res.status(409).json({ error: cardReturnedWords(mail), code: 'CARD_ALREADY_SENT' });
    if (status === 'claimed') return res.status(409).json({ error: 'They already have your card.', code: 'CARD_ALREADY_SENT' });
    const token = holidayCards.cardLinkToken(mail.id);
    if (!claimTokenMatches(mail, token)) {
      return res.status(409).json({ error: 'This link can’t be made again. Take the card back and send it again.', code: 'CARD_LINK_LOST' });
    }
    return res.json({ link: escrowClaimLink(mail.id, token) });
  } catch (err) {
    logger.error('Card link read error', { error: err.message, mailId: id, userId: senderId });
    return res.status(503).json({ error: 'Couldn’t get your link just now. Try again in a moment.', code: 'CARD_UNAVAILABLE' });
  }
});

/**
 * POST /api/mailbox/cards/:id/take-back
 * The sender takes their card back: one to a person until the carrier's 7 a.m. pickup (it's gone, and today's card is
 * free again), one by email or link until it's opened (its link then says the sender took it back).
 */
router.post('/cards/:id/take-back', verifyToken, async (req, res) => {
  // Sent survives the seasonal sending switch; taking back its waiting cards must too.
  if (!sentOn()) return sendCardsOff(res);
  const senderId = req.user.id;
  const { id } = req.params;
  const notHere = () => res.status(404).json({ error: 'This card isn’t here any more.', code: 'CARD_NOT_FOUND' });
  if (!UUID_REGEX.test(id)) return notHere();
  try {
    const { data: mail, error } = await supabaseAdmin.from('Mail')
      .select('id, sender_user_id, created_at, delivered_at, escrow_status, escrow_expires_at, object_id, mail_extracted')
      .eq('id', id).maybeSingle();
    if (error) throw new Error(error.message);
    if (!mail || String(mail.sender_user_id) !== String(senderId) || !holidayCards.isCard(mail)) return notHere();
    const now = new Date();
    // A card passed on (card_travel) comes back as a pass-on does, which frees its place.
    if (mail.mail_extracted?.card?.travel?.parent && mail.escrow_status !== 'withdrawn') {
      return reply(res, await takeBackPassOn(senderId, mail, now));
    }
    // Why it can't come back, as Sent says it: its email's or link's 90 days ended, they have it, or the carrier has it.
    const tooLate = (row) => res.status(409).json({
      error: holidayCards.sentStatus(row, now) === 'expired' ? cardReturnedWords(mail)
        : row.escrow_status ? 'They already have your card.' : 'The carrier has already picked up your card.',
      code: 'CARD_ALREADY_SENT' });
    if (!holidayCards.sentSummary(mail, now).can_take_back || holidayCards.sentStatus(mail, now) === 'expired') {
      return tooLate(mail);
    }

    if (mail.escrow_status) {
      const { data: withdrawn, error: updateError } = await supabaseAdmin.from('Mail')
        .update({ escrow_status: 'withdrawn' })
        .eq('id', id).eq('sender_user_id', senderId).eq('escrow_status', 'pending')
        .gt('escrow_expires_at', now.toISOString())
        .select('id');
      if (updateError) throw new Error(updateError.message);
      if (!withdrawn?.length) {
        // Opened or ended meanwhile: say which.
        const { data: fresh } = await supabaseAdmin.from('Mail')
          .select('escrow_status, escrow_expires_at').eq('id', id).maybeSingle();
        return tooLate({ ...mail, ...(fresh || {}) });
      }
    } else if (cardRequestOf(mail)) {
      // Only while it waits for the pickup, and nobody ever saw it. Sent with a request ID, it stays as a withdrawn
      // record with no recipient, note or picture (the shape a card by email has once taken back), so a late retry of
      // its send finds it and never sends it again.
      const { data: withdrawn, error: withdrawError } = await supabaseAdmin.from('Mail')
        .update({
          escrow_status: 'withdrawn', recipient_user_id: null, delivery_target_type: null, delivery_target_id: null,
          recipient_type: null, recipient_id: null, object_id: null,
          mail_extracted: { card: { request: cardRequestOf(mail), withdrawn: { reason: 'taken_back', at: now.toISOString() } } },
        })
        .eq('id', id).eq('sender_user_id', senderId).is('escrow_status', null)
        .gt('delivered_at', now.toISOString())
        .select('id');
      if (withdrawError) throw new Error(withdrawError.message);
      if (!withdrawn?.length) return tooLate(mail);
      await removeCardObject(mail.object_id);
    } else {
      // Only while it waits for the pickup: the row goes, and nobody ever saw it.
      const { data: removed, error: deleteError } = await supabaseAdmin.from('Mail').delete()
        .eq('id', id).eq('sender_user_id', senderId)
        .gt('delivered_at', now.toISOString())
        .select('id');
      if (deleteError) throw new Error(deleteError.message);
      if (!removed?.length) return tooLate(mail);
      await removeCardObject(mail.object_id);
    }
    // Its own photo and voice go with it: nobody will open them (services/holidayCardMedia).
    await cardMedia.removeForMail(id);
    logger.info('Christmas card taken back', { mailId: id, senderId });
    void recordFunnelEvent('card_taken_back', { userId: senderId, meta: { via: cardVia(mail) } });
    return res.json({ taken_back: true });
  } catch (err) {
    logger.error('Card take-back error', { error: err.message, mailId: id, userId: senderId });
    return res.status(503).json({ error: 'Couldn’t take your card back just now. Try again in a moment.', code: 'CARD_UNAVAILABLE' });
  }
});

// ---- Write back: one reply to a card (memories plan step 5, contract sections 4-8; mail-cards-experience Part 3) ----
// A reply is one more personal letter, from the card's recipient back to its sender, with the next 7 a.m. mail where the
// card's sender lives (a vacation hold doesn't keep it, as it keeps no card), and can be taken back until that pickup.
// Note only in this build (founder's D2), with the replier's signature. The three reply routes need `mailbox`,
// `holiday_card_memories` and the server-only `card_replies` (founder's D4), never `holiday_cards`, and work after
// December 31; the joined card needs only `mailbox`. A reply never says whether, or when, the other person opened it.
const repliesOn = () => areLaunchFeaturesEnabled(['mailbox', 'holiday_card_memories', 'card_replies']);
const REPLY_ROW_SELECT = 'id, sender_user_id, recipient_user_id, recipient_home_id, created_at, delivered_at, deleted_at, escrow_status, object_id, mail_extracted, sender_display';
const replyClosed = (error) => ({ status: 403, body: { error, code: 'CARD_REPLY_CLOSED' } });
const replyNotHere = () => ({ status: 404, body: { error: 'This card isn’t here any more.', code: 'CARD_NOT_FOUND' } });
const replyCantWrite = () => replyClosed('You can’t write back to this card.');
const replySchema = Joi.object({
  message: Joi.string().allow('').max(4000).required(),
  // One per reply draft, sent again with every retry of it: a repeat answers with the reply it stored.
  request_id: Joi.string().uuid().required(),
  signature: CARD_SIGNATURE_FIELD,
});

async function mailRow(id) {
  const { data, error } = await supabaseAdmin.from('Mail').select(REPLY_ROW_SELECT).eq('id', id).maybeSingle();
  if (error) throw new Error(error.message);
  return data || null;
}

/** What the replier sees of their reply: when it reaches them, and until when it can come back. */
function replySummary(reply, now) {
  const data = reply.mail_extracted?.card_reply || {};
  const arrives = holidayCards.usualDelivery(reply);
  const waiting = Date.parse(arrives) > now.getTime();
  return {
    id: reply.id, card_id: data.card_id || null, to_name: data.to_name || null,
    sent_at: reply.created_at ? new Date(reply.created_at).toISOString() : null,
    arrives_at: arrives ? new Date(arrives).toISOString() : null, arrives_on: data.arrives_on || null,
    take_back_until: waiting ? new Date(data.take_back_until || arrives).toISOString() : null,
    can_take_back: waiting, status: waiting ? 'waiting' : 'delivered',
  };
}

// What a repeat of a reply answers from the reply already stored for this card ({ status, body }), or null when there is
// none: the same request (200, or 409 CARD_REQUEST_SENT when its content changed), one a block withdrew (409
// CARD_TAKEN_BACK), or a second reply (409 CARD_REPLY_EXISTS). `look`: Look it over, which never answers 200.
function replyRepeat(existing, requestId, digest, now, { look = false } = {}) {
  if (!existing) return null;
  if (existing.escrow_status === 'withdrawn') {
    return { status: 409, body: { error: 'This card wasn’t sent.', code: 'CARD_TAKEN_BACK' } };
  }
  const request = existing.mail_extracted?.card_reply?.request;
  if (request?.id && request.id === requestId) {
    if (!look && request.digest === digest) return { status: 200, body: { reply: replySummary(existing, now) } };
    return { status: 409, body: { error: 'You’ve already sent this reply.', code: 'CARD_REQUEST_SENT', reply: replySummary(existing, now) } };
  }
  return { status: 409, body: { error: 'You’ve already written back to this card.', code: 'CARD_REPLY_EXISTS' } };
}

// Why this person can't write back to this card now, or null when they can: only its recipient, once it has arrived and
// its seal has lifted, while its sender's account is there and neither has blocked the other.
async function replyOpenRefusal(original, userId, now) {
  if (!holidayCards.isSealed(original, now) && Date.parse(original.delivered_at) <= now.getTime()) {
    if (!original.sender_user_id) return replyCantWrite();
    const { data: sender, error } = await supabaseAdmin.from('User').select('id').eq('id', original.sender_user_id).maybeSingle();
    if (error) throw new Error(error.message);
    if (!sender) return replyCantWrite();
    if (await isBlocked(userId, original.sender_user_id) || await cardMedia.blockedBeforeDelivery(original)) return replyCantWrite();
    return null;
  }
  if (Date.parse(original.delivered_at) > now.getTime()) return replyClosed('You can write back once the card arrives.');
  return replyClosed('You can write back once the card opens on Christmas morning.');
}

/**
 * Every check a reply goes through, for the reply and its look alike: the card (an open card this person received), the
 * note, a repeat of an earlier request, and who it goes to and when. Answers { answer } to send at once, or what the reply
 * stores.
 */
async function checkReply(userId, cardId, body, now, { look = false } = {}) {
  if (!UUID_REGEX.test(cardId)) return { answer: replyNotHere() };
  const original = await mailRow(cardId);
  if (!original || !holidayCards.isCard(original) || original.escrow_status === 'withdrawn' || original.deleted_at) {
    return { answer: replyNotHere() };
  }
  if (String(original.recipient_user_id) !== String(userId)) {
    return { answer: replyClosed('Only the person this card went to can write back.') };
  }
  const message = cardNote(body.message);
  if (!message) return { answer: { status: 400, body: { error: 'Write a few words first.', code: 'CARD_MESSAGE_EMPTY' } } };
  if ([...message].length > holidayCards.MESSAGE_LIMIT) {
    return { answer: { status: 400, body: { error: `Keep your reply to ${holidayCards.MESSAGE_LIMIT} letters.`, code: 'CARD_MESSAGE_TOO_LONG' } } };
  }
  const signed = holidayCards.cleanSignature(body.signature);
  if (signed.refusal === 'CARD_SIGNATURE_TOO_LONG') {
    return { answer: { status: 400, body: { error: 'Sign a little more simply, or leave your name typed.', code: signed.refusal } } };
  }
  if (signed.refusal) {
    return { answer: { status: 400, body: { error: 'Your signature didn’t come through. Sign again, or leave your name typed.', code: signed.refusal } } };
  }
  const requestId = String(body.request_id).toLowerCase();
  const digest = holidayCards.replyDigest({ cardId: original.id, message, signature: signed.signature });
  const rowId = holidayCards.replyRowId(original.id);
  const repeated = replyRepeat(await mailRow(rowId), requestId, digest, now, { look });
  if (repeated) return { answer: repeated };
  const withdrawn = original.mail_extracted?.card?.reply?.withdrawn_requests;
  if (Array.isArray(withdrawn) && withdrawn.includes(requestId)) {
    return { answer: { status: 409, body: { error: 'You took this card back.', code: 'CARD_TAKEN_BACK' } } };
  }
  const refusal = await replyOpenRefusal(original, userId, now);
  if (refusal) return { answer: refusal };

  const toUserId = original.sender_user_id;
  const zone = (await mailDelivery.personTimeZone(toUserId)) || mailDelivery.FALLBACK_TIME_ZONE;
  const timing = holidayCards.personDelivery({ arrival: 'next_morning', timeZone: zone, now, nextRound: mailDelivery.nextRound });
  const people = await loadChatPeople([userId, toUserId]);
  const data = {
    card_id: original.id, design: original.mail_extracted.card.design,
    year: original.mail_extracted.card.year || holidayCards.SEASON.year,
    // A strip of the card's own (none today), so the reply is drawn on the card as it was.
    ...(original.mail_extracted.card.strip ? { strip: original.mail_extracted.card.strip } : {}),
    request: { id: requestId, digest },
    to_name: people.get(String(toUserId))?.displayName || original.sender_display || null,
    arrives_on: mailDelivery.localDate(new Date(timing.delivered_at), zone),
    take_back_until: timing.take_back_until,
  };
  return { original, message, signature: signed.signature, rowId, toUserId, data, timing,
    fromName: await signedName(userId, toUserId) };
}

/**
 * POST /api/mailbox/cards/:id/reply/preview  { message, request_id, signature? }
 * Look it over for a reply: every check the reply runs, and what it would be (to whom, the day it arrives, until when it
 * can be taken back). Stores nothing. A request whose reply is already stored answers 409 CARD_REQUEST_SENT (with it).
 */
router.post('/cards/:id/reply/preview', verifyToken, validate(replySchema), async (req, res) => {
  if (!repliesOn()) return sendCardsOff(res);
  const userId = req.user.id;
  try {
    const now = new Date();
    const checked = await checkReply(userId, req.params.id, req.body, now, { look: true });
    if (checked.answer) return reply(res, checked.answer);
    return res.json({ reply: { card_id: checked.data.card_id, to_name: checked.data.to_name,
      arrives_at: checked.timing.delivered_at, arrives_on: checked.data.arrives_on, take_back_until: checked.timing.take_back_until } });
  } catch (err) {
    logger.error('Card reply preview error', { error: err.message, cardId: req.params.id, userId });
    return res.status(503).json({ error: 'Couldn’t check your reply just now. Try again in a moment.', code: 'CARD_UNAVAILABLE' });
  }
});

/**
 * POST /api/mailbox/cards/:id/reply  { message, request_id, signature? }
 * "Write back to {first name}": the one reply this card can have, from the person it went to, back to its sender, free
 * (no stamp, not the day's card). It comes with the sender's next 7 a.m. mail and can be taken back until then.
 * Answers 201 { reply }; a repeat of the same request 200 { reply }. 409 CARD_REPLY_EXISTS (a second reply),
 * CARD_REQUEST_SENT (the same request with other words), CARD_TAKEN_BACK (taken back, or withdrawn by a block);
 * 403 CARD_REPLY_CLOSED (not theirs, not arrived, still sealed, a block, or the sender's account is gone). The note lives
 * only in the reply's private stored copy, as a card's does.
 */
router.post('/cards/:id/reply', verifyToken, validate(replySchema), async (req, res) => {
  if (!repliesOn()) return sendCardsOff(res);
  const userId = req.user.id;
  const cardId = req.params.id;
  try {
    const now = new Date();
    const checked = await checkReply(userId, cardId, req.body, now);
    if (checked.answer) return reply(res, checked.answer);
    const { original, message, signature, rowId, toUserId, data, timing, fromName } = checked;

    let objectResult;
    try {
      objectResult = await createMailObject({ senderId: userId, objectPayload: {
        version: 'mailjson_v1', objectFormat: 'plain_text', mimeType: 'text/plain',
        envelope: { type: 'letter', subject: holidayCards.replySubjectOf(original.mail_extracted.card), attachments: [] },
        recipient: { mode: 'user', userId: toUserId, deliveryTargetType: 'user', deliveryTargetId: toUserId },
        body: { content: message, payload: { card_reply: data, ...(signature ? { signature } : {}) } },
        createdAt: now.toISOString(),
      } });
    } catch (objectErr) {
      logger.warn('Card reply copy not stored', { cardId, userId, error: objectErr.message });
      return res.status(503).json({ error: 'Couldn’t send your reply just now. Try again in a moment.', code: 'CARD_UNAVAILABLE' });
    }
    const stored = {
      id: rowId, sender_user_id: userId, sender_entity_id: null, sender_display: fromName, sender_trust: 'pantopus_user',
      sender_business_name: null, sender_address: null, type: 'letter', subject: holidayCards.replySubjectOf(original.mail_extracted.card),
      display_title: holidayCards.replySubjectOf(original.mail_extracted.card), content: '', content_excerpt: '', preview_text: null, attachments: [],
      payout_amount: null, category: holidayCards.REPLY_TAG, tags: [holidayCards.REPLY_TAG, holidayCards.SEASON.tag],
      priority: 'normal', expires_at: null, object_id: objectResult.objectId, mail_type: 'letter', primary_action: 'open',
      action_required: false, ack_required: false, ack_status: null, mail_object_type: 'envelope',
      mail_extracted: { card_reply: data }, recipient_home_id: null, address_id: null, address_home_id: null,
      attn_user_id: null, attn_label: null, delivery_visibility: null, recipient_user_id: toUserId,
      delivery_target_type: 'user', delivery_target_id: toUserId, recipient_type: 'user', recipient_id: toUserId,
      drawer: 'personal',
    };
    const { data: inserted, error: insertError } = await insertMailWithCompatibility(stored,
      { delivery: { delivered_at: timing.delivered_at, special_delivery: false } });
    let mail = insertError ? null : inserted;
    if (!mail) {
      // The card's one reply row may be there all the same: this request's, with only its answer lost, or another's.
      const found = await mailRow(rowId).catch(() => null);
      if (found && found.object_id === objectResult.objectId) {
        mail = found;
      } else {
        await removeCardObject(objectResult.objectId);
        const repeated = replyRepeat(found, data.request.id, data.request.digest, now);
        if (repeated) return reply(res, repeated);
        if (insertError?.message === 'MAIL_RECIPIENT_UNAVAILABLE') return reply(res, replyCantWrite());
        logger.error('Card reply not stored', { cardId, userId, error: insertError?.message || null });
        return res.status(503).json({ error: 'Couldn’t send your reply just now. Try again in a moment.', code: 'CARD_UNAVAILABLE' });
      }
    }
    logMailEvent('holiday_card_reply_sent', mail.id, userId, { cardId: original.id });
    logger.info('Christmas card reply sent', { mailId: mail.id, cardId: original.id, senderId: userId });
    void recordFunnelEvent('card_reply_sent', { userId });
    return res.status(201).json({ reply: replySummary(mail, now) });
  } catch (err) {
    logger.error('Card reply error', { error: err.message, cardId, userId });
    return res.status(503).json({ error: 'Couldn’t send your reply just now. Try again in a moment.', code: 'CARD_UNAVAILABLE' });
  }
});

/**
 * POST /api/mailbox/cards/:id/reply/take-back
 * Take back the caller's reply to card `:id` (or the reply's own id) while it waits for the 7 a.m. pickup. The reply's
 * row goes, which frees the card's one reply, and its request ID is kept on the card so a late retry of it never sends
 * (409 CARD_TAKEN_BACK). 200 { taken_back: true, card_id }; 409 CARD_ALREADY_SENT once the carrier has it.
 */
router.post('/cards/:id/reply/take-back', verifyToken, async (req, res) => {
  if (!repliesOn()) return sendCardsOff(res);
  const userId = req.user.id;
  const { id } = req.params;
  const notHere = () => reply(res, { status: 404, body: { error: 'This reply isn’t here any more.', code: 'CARD_NOT_FOUND' } });
  if (!UUID_REGEX.test(id)) return notHere();
  try {
    const now = new Date();
    const asked = await mailRow(id);
    const cardId = holidayCards.isReply(asked) ? asked.mail_extracted.card_reply.card_id : id;
    const replyRow = holidayCards.isReply(asked) ? asked : await mailRow(holidayCards.replyRowId(cardId));
    if (!replyRow || !holidayCards.isReply(replyRow) || String(replyRow.sender_user_id) !== String(userId)
      || replyRow.escrow_status === 'withdrawn') return notHere();
    const tooLate = () => reply(res, { status: 409, body: { error: 'The carrier has already picked up your reply.', code: 'CARD_ALREADY_SENT' } });
    if (!replySummary(replyRow, now).can_take_back) return tooLate();
    // Its request ID goes on the card first, so a retry of it can't send it again once the row has gone.
    const requestId = replyRow.mail_extracted.card_reply.request?.id;
    const original = requestId ? await mailRow(cardId) : null;
    if (original && holidayCards.isCard(original)) {
      const card = original.mail_extracted.card;
      const kept = Array.isArray(card.reply?.withdrawn_requests) ? card.reply.withdrawn_requests : [];
      if (!kept.includes(requestId)) {
        const { error: markError } = await supabaseAdmin.from('Mail')
          .update({ mail_extracted: { ...original.mail_extracted, card: { ...card, reply: { ...(card.reply || {}), withdrawn_requests: [...kept, requestId] } } } })
          .eq('id', original.id);
        if (markError) throw new Error(markError.message);
      }
    }
    const { data: removed, error: deleteError } = await supabaseAdmin.from('Mail').delete()
      .eq('id', replyRow.id).eq('sender_user_id', userId).gt('delivered_at', now.toISOString()).select('id');
    if (deleteError) throw new Error(deleteError.message);
    if (!removed?.length) return tooLate();
    await removeCardObject(replyRow.object_id);
    logger.info('Christmas card reply taken back', { mailId: replyRow.id, cardId, senderId: userId });
    return res.json({ taken_back: true, card_id: cardId });
  } catch (err) {
    logger.error('Card reply take-back error', { error: err.message, mailId: id, userId });
    return res.status(503).json({ error: 'Couldn’t take your reply back just now. Try again in a moment.', code: 'CARD_UNAVAILABLE' });
  }
});

// ---- The travelling card (launch key card_travel; docs/product/travelling-card-2026-11-21, Part 1) ----
// Whoever receives a card that travels can pass the same card on, free, with a note of their own, to up to two people
// (D1): to a person on Pantopus, an email address or by link, as "Who it's for". A passed-on card is stored by storeCard
// with no postage mark (no stamp, never the day's card), the same picture, the next hop, its parent and the journey's
// id, under a row id made from its parent and its place (services/cardTravel placeRowId), so the database refuses a
// third and two sends at once can't both take a place. services/cardTravel keeps the towns, journeys and notices.
const travelRoutesOff = (res) => res.status(404).json({ error: 'Not found' });
const travelUnavailable = () => ({ status: 503, body: { error: 'Couldn’t pass your card on just now. Try again in a moment.', code: 'CARD_UNAVAILABLE' } });
const travelTownSchema = Joi.object({ id: Joi.string().max(16).required() });
const passOnSchema = Joi.object({
  to: Joi.object({
    user_id: Joi.string().uuid(),
    email: Joi.string().email().max(320),
    link: Joi.boolean().valid(true),
  }).xor('user_id', 'email', 'link').required(),
  message: Joi.string().allow('').max(4000).required(),
  signature: CARD_SIGNATURE_FIELD,
  // One per pass-on draft, sent again with every retry of it: a repeat answers with the card it stored.
  request_id: Joi.string().uuid().required(),
  // Which of the card's two places it takes (piece.card.travel.next_place).
  place: Joi.number().integer().min(1).max(cardTravel.PLACES).required(),
});
const travelRefusal = (status, error, code) => ({ status, body: { error, code } });
const TRAVEL_PLACE_GENERATIONS = 10;

/**
 * The row a pass-on in this place of this card stores, and what is there now: the place's rows are tried in order (one
 * per earlier pass-on taken back by email or link, or withdrawn by a block, which keep their rows), and the first with
 * no row is free. { rowId, occupied, withdrawn } where `occupied` is the live card in the place, if any, and
 * `withdrawn` the request IDs of the place's withdrawn cards.
 */
async function travelPlace(parentId, place) {
  const ids = Array.from({ length: TRAVEL_PLACE_GENERATIONS }, (_, g) => cardTravel.placeRowId(parentId, place, g));
  const { data, error } = await supabaseAdmin.from('Mail').select(CARD_REQUEST_SELECT).in('id', ids);
  if (error) throw new Error(error.message);
  const byId = new Map((data || []).map((row) => [row.id, row]));
  const withdrawn = [];
  for (const id of ids) {
    const row = byId.get(id);
    if (!row) return { rowId: id, occupied: null, withdrawn };
    if (row.escrow_status === 'withdrawn') {
      if (cardRequestOf(row)?.id) withdrawn.push(cardRequestOf(row).id);
      continue;
    }
    return { rowId: id, occupied: row, withdrawn };
  }
  return { rowId: null, occupied: null, withdrawn };
}

/**
 * Every check a pass-on goes through, for it and its look alike: the card (a travelling card this person received,
 * open, with a place left), a repeat of an earlier request, the note, the sender's town, who it goes to (not someone the
 * card has been to on its way, not a business, the blocks, one card for one morning, the email limits) and when it
 * arrives (a person's next 7 a.m.; an email goes now; a link works now). Answers { answer } to send at once, or what
 * storeCard stores.
 */
async function checkPassOn(userId, cardId, body, now, { look = false } = {}) {
  if (!UUID_REGEX.test(cardId)) return { answer: replyNotHere() };
  const { data: parent, error } = await supabaseAdmin.from('Mail').select(`${REPLY_ROW_SELECT}, escrow_recipient_contact`)
    .eq('id', cardId).maybeSingle();
  if (error) throw new Error(error.message);
  if (!parent || !holidayCards.isCard(parent) || parent.escrow_status === 'withdrawn' || parent.deleted_at) {
    return { answer: replyNotHere() };
  }
  if (String(parent.recipient_user_id) !== String(userId)) {
    return { answer: travelRefusal(403, 'Only the person this card went to can pass it on.', 'CARD_TRAVEL_NOT_YOURS') };
  }
  const travel = parent.mail_extracted.card.travel;
  if (!travel?.journey) return { answer: travelRefusal(403, 'This card doesn’t travel.', 'CARD_TRAVEL_OFF') };

  const place = Number(body.place);
  const requestId = String(body.request_id).toLowerCase();
  const message = cardNote(body.message);
  const signed = cardTableOn() ? holidayCards.cleanSignature(body.signature) : { signature: null };
  const digest = cardTravel.passOnDigest({ parentId: parent.id, place, message, signature: signed.signature || null, to: body.to });
  // A repeat of this request answers from the card it stored; a request taken back never sends again.
  const slot = await travelPlace(parent.id, place);
  if (slot.withdrawn.includes(requestId) || (travel.taken_back || []).includes(requestId)) return { answer: cardTakenBack(null) };
  if (slot.occupied) {
    const stored = slot.occupied;
    if (cardRequestOf(stored)?.id === requestId) {
      if (!look && cardRequestOf(stored).digest === digest) return { answer: { status: 200, body: cardAnswer(stored, now) } };
      return { answer: cardRequestSent(stored, now) };
    }
  }
  const rows = await cardTravel.journeyRows(travel.journey);
  const tree = cardTravel.journeyTree(rows);
  const own = tree.byId.get(parent.id);
  if (!own) return { answer: replyNotHere() };
  const places = cardTravel.placesOf(tree, own);
  const refusal = cardTravel.passOnRefusal(own, userId, now, places.left);
  if (refusal) return { answer: travelRefusal(refusal.code === 'CARD_TRAVEL_FULL' ? 409 : 403, refusal.error, refusal.code) };
  if (!slot.rowId) return { answer: travelRefusal(429, 'You can pass it on again tomorrow.', 'CARD_TRAVEL_PLACE_TAKEN') };
  if (slot.occupied || places.taken.has(place)) {
    return { answer: travelRefusal(409, 'You just passed this card on. Open it again to see who has it.', 'CARD_TRAVEL_PLACE_TAKEN') };
  }

  if (!message) return { answer: travelRefusal(400, 'Write a few words first.', 'CARD_MESSAGE_EMPTY') };
  if ([...message].length > holidayCards.MESSAGE_LIMIT) {
    return { answer: travelRefusal(400, `Keep the note to ${holidayCards.MESSAGE_LIMIT} letters.`, 'CARD_MESSAGE_TOO_LONG') };
  }
  if (signed.refusal === 'CARD_SIGNATURE_TOO_LONG') {
    return { answer: travelRefusal(400, 'Sign a little more simply, or leave your name typed.', signed.refusal) };
  }
  if (signed.refusal) {
    return { answer: travelRefusal(400, 'Your signature didn’t come through. Sign again, or leave your name typed.', signed.refusal) };
  }

  const { data: sender, error: senderError } = await supabaseAdmin.from('User')
    .select('id, email, account_type').eq('id', userId).maybeSingle();
  if (senderError) throw new Error(senderError.message);
  if (!sender || sender.account_type === 'business') {
    return { answer: travelRefusal(403, 'Christmas cards are sent from a personal account.', 'CARD_SENDER_NOT_PERSON') };
  }
  const senderZone = (await mailDelivery.personTimeZone(userId)) || mailDelivery.FALLBACK_TIME_ZONE;
  if (!holidayCards.seasonOpen(senderZone, now)) {
    return { answer: travelRefusal(410, 'Christmas cards are done for this year.', 'CARDS_CLOSED') };
  }
  const design = holidayCards.designById(parent.mail_extracted.card.design);
  if (!design) return { answer: replyNotHere() };
  const town = await cardTravel.travelTown(userId);
  if (!town) return { answer: travelRefusal(409, 'Where does it start? Choose your town first.', 'CARD_TRAVEL_NEEDS_TOWN') };

  // Not to someone the card has already been to on its way here: everyone who sent or received it, by account or address.
  const chain = cardTravel.chainTo(tree, own);
  const heldBy = new Set(chain.flatMap((row) => [row.sender_user_id, row.recipient_user_id]).filter(Boolean).map(String));
  const been = () => ({ answer: travelRefusal(409, 'This card has already been to them.', 'CARD_TRAVEL_BEEN_THERE') });
  if (body.to.user_id) {
    if (heldBy.has(String(body.to.user_id)) && String(body.to.user_id) !== String(userId)) return been();
    const { data: person, error: personError } = await supabaseAdmin.from('User').select('id, account_type')
      .eq('id', body.to.user_id).maybeSingle();
    if (personError) throw new Error(personError.message);
    if (person?.account_type === 'business') {
      return { answer: travelRefusal(403, 'A Christmas card goes to a person, not a business.', 'CARD_RECIPIENT_BUSINESS') };
    }
  } else if (body.to.email) {
    const address = normalizeEscrowContact(body.to.email);
    const addresses = new Set(chain.map((row) => normalizeEscrowContact(row.escrow_recipient_contact || '')).filter(Boolean));
    if (heldBy.size) {
      const { data: held } = await supabaseAdmin.from('User').select('email').in('id', [...heldBy]);
      for (const row of held || []) if (row.email) addresses.add(normalizeEscrowContact(row.email));
    }
    if (address !== normalizeEscrowContact(sender.email || '') && addresses.has(address)) return been();
  }

  const from = { design, message, sender, senderZone, signature: signed.signature, media: null, mediaFiles: [] };
  const checked = await checkCardRecipient(userId, { to: body.to, arrival: body.to.user_id ? 'next_morning' : 'now' }, now, from, {
    ownRowId: slot.rowId, free: true,
    travel: { journey: travel.journey, hop: Number(travel.hop) + 1, parent: parent.id, place,
      from: cardTravel.stopOf(town, mailDelivery.localDate(now, senderZone)), to: null },
  });
  if (checked.refusal) return { answer: checked.refusal };
  return { checked, rowId: slot.rowId, requestId, digest, place, town };
}

/**
 * GET /api/mailbox/cards/towns?q=<a few letters or a ZIP code>
 * "Your town or ZIP code" (D4): up to 8 towns from the Census lists bundled with the server, { towns: [{ id, town, state,
 * label, zip? }] }, bigger towns first. With no q: { towns: [], suggested } where `suggested` is the town nearest where
 * the person's location says they are ("Use Vancouver, WA"), or null. No call to an outside service.
 */
router.get('/cards/towns', verifyToken, async (req, res) => {
  if (!cardTravel.travelOn()) return travelRoutesOff(res);
  try {
    const q = String(req.query.q || '').slice(0, 64);
    if (!q.trim()) {
      let suggested = null;
      try {
        // eslint-disable-next-line global-require
        const { resolveLocation } = require('../services/context/locationResolver');
        const here = await resolveLocation(req.user.id);
        suggested = cardTravel.nearestTown(here?.latitude, here?.longitude);
      } catch (_) { /* no suggestion */ }
      return res.json({ towns: [], suggested });
    }
    return res.json({ towns: cardTravel.searchTowns(q) });
  } catch (err) {
    logger.error('Card towns read error', { error: err.message, userId: req.user.id });
    return res.status(503).json({ error: 'Couldn’t look up towns just now. Try again in a moment.', code: 'CARD_UNAVAILABLE' });
  }
});

/**
 * PUT /api/mailbox/cards/town  { id }  (an id from GET /cards/towns)
 * Keeps the chosen town in the person's profile town fields (User.city, state and zipcode; D4), asked once. A card that
 * reached them while they had no town reaches it now. Answers { town: "Vancouver, WA" }; 400 CARD_TOWN_UNKNOWN.
 */
router.put('/cards/town', verifyToken, cardSignatureLimiter, validate(travelTownSchema), async (req, res) => {
  if (!cardTravel.travelOn()) return travelRoutesOff(res);
  const userId = req.user.id;
  try {
    const town = cardTravel.townById(req.body.id);
    if (!town) return res.status(400).json({ error: 'Choose a town from the list.', code: 'CARD_TOWN_UNKNOWN' });
    const { data: user, error } = await supabaseAdmin.from('User').select('zipcode').eq('id', userId).maybeSingle();
    if (error) throw new Error(error.message);
    // Picked by its ZIP code: that ZIP. By name: their ZIP stays if it is in that town, else it goes.
    const kept = user?.zipcode ? cardTravel.matchTown({ zipcode: user.zipcode }) : null;
    const zipcode = town.zip || (kept && kept.town === town.town && kept.state === town.state ? user.zipcode : null);
    const { error: updateError } = await supabaseAdmin.from('User')
      .update({ city: town.town, state: town.state, zipcode }).eq('id', userId);
    if (updateError) throw new Error(updateError.message);
    const shown = cardTravel.label(await cardTravel.travelTown(userId)) || cardTravel.label(town);
    cardTravel.reachedTownOf(userId).catch(() => {});
    logger.info('Travelling card town kept', { userId });
    return res.json({ town: shown });
  } catch (err) {
    logger.error('Card town save error', { error: err.message, userId });
    return res.status(503).json({ error: 'Couldn’t keep your town just now. Try again in a moment.', code: 'CARD_UNAVAILABLE' });
  }
});

/**
 * POST /api/mailbox/cards/:id/pass-on/preview  (the body of POST /cards/:id/pass-on)
 * Look it over for a pass-on: every check the pass-on runs, storing and sending nothing. { pass_on: { place, to_name,
 * by_email, by_link?, arrives_at, arrives_on, take_back_until, town, postmark } }. `town` is the sender's town as it
 * goes on the journey ("Tampa, FL"); `postmark` the one this pass-on strikes ({ town, state, on }). A request whose card
 * is already stored answers 409 CARD_REQUEST_SENT with it.
 */
router.post('/cards/:id/pass-on/preview', verifyToken, validate(passOnSchema), async (req, res) => {
  if (!cardTravel.travelOn()) return travelRoutesOff(res);
  const userId = req.user.id;
  try {
    const now = new Date();
    const checked = await checkPassOn(userId, req.params.id, req.body, now, { look: true });
    if (checked.answer) return reply(res, checked.answer);
    const { card, toEmail, delivery } = checked.checked;
    return res.json({ pass_on: { place: checked.place, to_name: card.to_name, by_email: Boolean(toEmail),
      ...(card.by_link ? { by_link: true } : {}), arrives_at: toEmail || card.by_link ? null : delivery.delivered_at,
      arrives_on: card.arrives_on || null, take_back_until: card.take_back_until || null, town: cardTravel.label(checked.town),
      // The postmark this pass-on strikes (the town it leaves, today where its sender lives), for the sealing table.
      postmark: { town: card.travel.from.town, state: card.travel.from.state ?? null, on: card.travel.from.on } } });
  } catch (err) {
    logger.error('Card pass-on preview error', { error: err.message, cardId: req.params.id, userId });
    return res.status(503).json({ error: 'Couldn’t check your card just now. Try again in a moment.', code: 'CARD_UNAVAILABLE' });
  }
});

/**
 * POST /api/mailbox/cards/:id/pass-on  { to: { user_id } | { email } | { link: true }, message, signature?, request_id, place }
 * "Send it on": the same card goes on, with the sender's note, to the next person, free. To a person it comes with their
 * next 7 a.m. mail and can be taken back until then; an email goes now; a link works now. Answers 201 { card } as a
 * send does (card.travel.journey, and { link } by link); a repeat of the same request 200. Refusals in plain words:
 * 403 CARD_TRAVEL_NOT_YOURS, CARD_TRAVEL_NOT_OPEN, CARD_TRAVEL_SEALED, CARD_TRAVEL_OFF, CARD_RECIPIENT_BUSINESS,
 * MAIL_RECIPIENT_BLOCKED, CARD_SENDER_NOT_PERSON; 409 CARD_TRAVEL_FULL, CARD_TRAVEL_PLACE_TAKEN, CARD_TRAVEL_BEEN_THERE,
 * CARD_TRAVEL_NEEDS_TOWN, CARD_REQUEST_SENT, CARD_TAKEN_BACK; 429 CARD_SAME_MORNING, MAIL_SEND_LIMIT; 410 CARDS_CLOSED.
 */
router.post('/cards/:id/pass-on', verifyToken, validate(passOnSchema), async (req, res) => {
  if (!cardTravel.travelOn()) return travelRoutesOff(res);
  const userId = req.user.id;
  try {
    const now = new Date();
    const checked = await checkPassOn(userId, req.params.id, req.body, now);
    if (checked.answer) return reply(res, checked.answer);
    const answer = await storeCard({ senderId: userId, checked: checked.checked, requestId: checked.requestId,
      rowId: checked.rowId, digest: checked.digest, now, free: true });
    if (answer.status === 201) {
      logger.info('Travelling card passed on', { mailId: answer.body.card?.id, cardId: req.params.id, senderId: userId });
      // A card by email or link is in nobody's mailbox until it's taken; a person's reaches them at 7 a.m.
      const to = req.body.to || {};
      void recordFunnelEvent('card_passed_on', { userId, meta: { place: Number(req.body.place),
        via: to.link ? 'link' : to.email ? 'email' : 'person' } });
    }
    return reply(res, answer);
  } catch (err) {
    logger.error('Card pass-on error', { error: err.message, cardId: req.params.id, userId });
    return reply(res, travelUnavailable());
  }
});

/**
 * Take back a card the caller passed on ({ status, body }): to a person until the carrier's 7 a.m. pickup (its row goes,
 * which frees its place, and its request ID is kept on the card it came from so a late retry never sends it), by email
 * or link until it's opened (it stays withdrawn; its place's next card takes the next row). 200 { taken_back: true,
 * card_id, place }.
 */
async function takeBackPassOn(userId, mail, now) {
  const travel = mail.mail_extracted.card.travel;
  const tooLate = () => ({ status: 409, body: { error: mail.escrow_status ? 'They already have your card.'
    : 'The carrier has already picked up your card.', code: 'CARD_ALREADY_SENT' } });
  if (mail.escrow_status) {
    const { data: withdrawn, error } = await supabaseAdmin.from('Mail').update({ escrow_status: 'withdrawn' })
      .eq('id', mail.id).eq('sender_user_id', userId).eq('escrow_status', 'pending').gt('escrow_expires_at', now.toISOString())
      .select('id');
    if (error) throw new Error(error.message);
    if (!withdrawn?.length) return tooLate();
  } else {
    if (!(Date.parse(mail.delivered_at) > now.getTime())) return tooLate();
    const requestId = cardRequestOf(mail)?.id;
    if (requestId) {
      const { data: parent, error } = await supabaseAdmin.from('Mail').select('id, mail_extracted').eq('id', travel.parent).maybeSingle();
      if (error) throw new Error(error.message);
      const parentTravel = parent?.mail_extracted?.card?.travel;
      if (parentTravel && !(parentTravel.taken_back || []).includes(requestId)) {
        const { error: markError } = await supabaseAdmin.from('Mail').update({ mail_extracted: { ...parent.mail_extracted,
          card: { ...parent.mail_extracted.card, travel: { ...parentTravel, taken_back: [...(parentTravel.taken_back || []), requestId] } } } })
          .eq('id', parent.id);
        if (markError) throw new Error(markError.message);
      }
    }
    const { data: removed, error: deleteError } = await supabaseAdmin.from('Mail').delete()
      .eq('id', mail.id).eq('sender_user_id', userId).gt('delivered_at', now.toISOString()).select('id');
    if (deleteError) throw new Error(deleteError.message);
    if (!removed?.length) return tooLate();
    await removeCardObject(mail.object_id);
  }
  logger.info('Travelling card pass-on taken back', { mailId: mail.id, cardId: travel.parent, senderId: userId });
  return { status: 200, body: { taken_back: true, card_id: travel.parent, place: travel.place ?? null } };
}

/**
 * POST /api/mailbox/cards/:id/pass-on/take-back  (`:id`: the card the caller passed on)
 * As a card's take-back, for a pass-on: its place is free again. 404 CARD_NOT_FOUND; 409 CARD_ALREADY_SENT once the
 * carrier or they have it.
 */
router.post('/cards/:id/pass-on/take-back', verifyToken, async (req, res) => {
  if (!cardTravel.travelOn()) return travelRoutesOff(res);
  const userId = req.user.id;
  const { id } = req.params;
  const notHere = () => res.status(404).json({ error: 'This card isn’t here any more.', code: 'CARD_NOT_FOUND' });
  if (!UUID_REGEX.test(id)) return notHere();
  try {
    const { data: mail, error } = await supabaseAdmin.from('Mail').select(CARD_REQUEST_SELECT).eq('id', id).maybeSingle();
    if (error) throw new Error(error.message);
    if (!mail || String(mail.sender_user_id) !== String(userId) || !mail.mail_extracted?.card?.travel?.parent
      || mail.escrow_status === 'withdrawn') return notHere();
    return reply(res, await takeBackPassOn(userId, mail, new Date()));
  } catch (err) {
    logger.error('Card pass-on take-back error', { error: err.message, mailId: id, userId });
    return res.status(503).json({ error: 'Couldn’t take your card back just now. Try again in a moment.', code: 'CARD_UNAVAILABLE' });
  }
});

// The public journey routes: no sign-in, rate limited by network address. 600 a minute: the web's own servers read
// them for every journey page and picture (each journey kept 60 seconds there), and must never be shut out.
const journeyLimiter = rateLimit({
  windowMs: 60 * 1000,
  limit: 600,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  keyGenerator: clientIpKey,
  message: { error: 'Too many at once. Try again in a minute.', code: 'CARD_JOURNEY_LIMIT' },
});

/**
 * GET /api/mailbox/cards/journeys
 * Public: all cards this Christmas (D3): { states, of: 50, state_codes, travelling, miles, line: "All cards this
 * Christmas: 31 of 50 states." }. Kept for five minutes.
 */
router.get('/cards/journeys', journeyLimiter, async (req, res) => {
  if (!cardTravel.travelOn()) return travelRoutesOff(res);
  try {
    res.set('Cache-Control', 'public, max-age=300');
    return res.json({ goal: await cardTravel.goalLine() });
  } catch (err) {
    logger.error('Card journeys read error', { error: err.message });
    return res.status(503).json({ error: 'Couldn’t load the journeys just now. Try again in a moment.', code: 'CARD_UNAVAILABLE' });
  }
});

/**
 * GET /api/mailbox/cards/journeys/:journey
 * Public, no sign-in: one card's journey (services/cardTravel publicJourney): its picture, its stops as { town, state,
 * lat, lon, on, from, holding } (`from`: the index of the stop it came from; `holding`: a town holding the card now),
 * miles, towns, states, days and the goal line. Towns and dates only: never a name, address, note or id of a person or
 * of mail. 404 when there is no such journey.
 */
router.get('/cards/journeys/:journey', journeyLimiter, async (req, res) => {
  if (!cardTravel.travelOn()) return travelRoutesOff(res);
  const notHere = () => res.status(404).json({ error: 'This journey isn’t here.', code: 'CARD_JOURNEY_NOT_FOUND' });
  if (!UUID_REGEX.test(req.params.journey)) return notHere();
  try {
    const journey = await cardTravel.publicJourney(req.params.journey.toLowerCase());
    if (!journey) return notHere();
    res.set('Cache-Control', 'public, max-age=60');
    return res.json({ journey });
  } catch (err) {
    logger.error('Card journey read error', { error: err.message });
    return res.status(503).json({ error: 'Couldn’t load this journey just now. Try again in a moment.', code: 'CARD_UNAVAILABLE' });
  }
});

// Whether a public card's page shows its words yet: what GET /cards/public/:publicId answers by, and what
// PUT /cards/:id/public tells the apps (`shows_now`), so the two never disagree. Once the card has reached its person
// and its seal has lifted. A card by email set for a later 7 a.m. or for Christmas morning is stored as delivered the
// moment it is sent, so it also waits for its email to go: the link gave the card away before its email did. Never a
// photo card, which has no public page (its front is the sender's own photo).
function publicCardShowsNow(mail, now = new Date()) {
  const emailAt = holidayCards.emailSendAt(mail);
  return !holidayCards.isPhotoCardDesign(mail?.mail_extracted?.card?.design)
    && !holidayCards.isSealed(mail, now)
    && Boolean(mail?.delivered_at) && Date.parse(mail.delivered_at) <= now.getTime()
    && !(emailAt && Date.parse(emailAt) > now.getTime());
}

/**
 * PUT /api/mailbox/cards/:id/public  { public: true | false }
 * The sender's choice to let anyone with the link read their card (founder, 2026-11-29: Christmas cards can be public
 * as well, private by default). On, the card gets a random link id (`mail_extracted.card.public`, written by the
 * server only), kept if it has one; off, the id goes and its link stops working at once. Answers { public_id } (null
 * while private). Only the sender's own card, never a reply or one taken back, and never a photo card
 * (400 CARD_PUBLIC_PHOTO_CARD; one that has a link can still turn it off).
 */
router.put('/cards/:id/public', verifyToken, async (req, res) => {
  if (!sentOn()) return sendCardsOff(res);
  const senderId = req.user.id;
  const { id } = req.params;
  const notHere = () => res.status(404).json({ error: 'This card isn’t here any more.', code: 'CARD_NOT_FOUND' });
  if (!UUID_REGEX.test(id)) return notHere();
  if (typeof req.body?.public !== 'boolean') {
    return res.status(400).json({ error: 'Say whether the card is public.', code: 'CARD_PUBLIC_INVALID' });
  }
  try {
    const { data: mail, error } = await supabaseAdmin.from('Mail')
      .select('id, sender_user_id, escrow_status, delivered_at, mail_extracted').eq('id', id).maybeSingle();
    if (error) throw new Error(error.message);
    const card = mail?.mail_extracted?.card;
    if (!mail || String(mail.sender_user_id) !== String(senderId) || !holidayCards.isCard(mail)
      || card.withdrawn || mail.escrow_status === 'withdrawn') return notHere();
    if (req.body.public && holidayCards.isPhotoCardDesign(card.design)) {
      return res.status(400).json({ error: 'A photo card can’t be made public.', code: 'CARD_PUBLIC_PHOTO_CARD' });
    }
    const current = card.public?.id || null;
    const next = req.body.public ? (current || crypto.randomUUID()) : null;
    if (next !== current) {
      // Only this key is written, against the row as it is now (holidayCards.setCardKeys): the whole value written back
      // undid a change made meanwhile, such as the card's email being marked sent.
      await holidayCards.setCardKeys(id, next ? { set: { public: { id: next, at: new Date().toISOString() } } } : { unset: ['public'] });
      logger.info('Christmas card public link changed', { mailId: id, senderId, public: Boolean(next) });
    }
    // Whether the link shows the card's words yet (GET /cards/public/:publicId waits until it has arrived and its seal
    // has lifted), so the apps don't say "now" for a card still on its way.
    return res.json({ public_id: next, shows_now: publicCardShowsNow(mail) });
  } catch (err) {
    logger.error('Card public link error', { error: err.message, mailId: id, userId: senderId });
    return res.status(503).json({ error: 'Couldn’t change who can see your card just now. Try again in a moment.', code: 'CARD_UNAVAILABLE' });
  }
});

/**
 * GET /api/mailbox/cards/public/:publicId
 * Public, no sign-in: a card its sender made public (PUT /cards/:id/public), for its page (/cards/<slug>?card=<id>).
 * What a share picture with "words and name" shows: the picture, its caption, the note and the sender's first name.
 * Never the recipient, an address, the signature, a photo, a voice or any id of a person or of mail. Only once the
 * card has reached its person and its seal has lifted (by email, once its email has gone: publicCardShowsNow), so the
 * link never gives it away first; 404 otherwise, for a photo card, and for a link turned off. Not cached, so turning
 * it off works at once.
 */
router.get('/cards/public/:publicId', journeyLimiter, async (req, res) => {
  if (!cardsOn()) return sendCardsOff(res);
  const notHere = () => res.status(404).json({ error: 'This card isn’t public.', code: 'CARD_NOT_PUBLIC' });
  const publicId = String(req.params.publicId || '').toLowerCase();
  if (!UUID_REGEX.test(publicId)) return notHere();
  try {
    const { data: rows, error } = await supabaseAdmin.from('Mail')
      .select('id, sender_user_id, sender_display, delivered_at, escrow_status, object_id, mail_extracted')
      .eq('mail_extracted->card->public->>id', publicId).limit(1);
    if (error) throw new Error(error.message);
    const mail = rows?.[0];
    const now = new Date();
    if (!mail || !holidayCards.isCard(mail) || mail.mail_extracted.card.withdrawn || mail.escrow_status === 'withdrawn'
      || !publicCardShowsNow(mail, now)) {
      return notHere();
    }
    const view = holidayCards.cardView(mail, now);
    const [{ payload }, people] = await Promise.all([
      mail.object_id ? mailObjects.readPayload(mail.object_id) : { payload: null },
      loadChatPeople([mail.sender_user_id]),
    ]);
    const fromName = people.get(String(mail.sender_user_id))?.displayName || mail.sender_display || '';
    res.set('Cache-Control', 'private, no-store');
    return res.json({
      card: {
        design: view.design, slug: view.slug, caption: view.caption, year: view.year, ...holidayCards.kindFields(mail.mail_extracted.card, { short: true }),
        note: payload?.body?.content || '',
        from: String(fromName).trim().split(/\s+/)[0] || null,
      },
    });
  } catch (err) {
    logger.error('Public card read error', { error: err.message });
    return res.status(503).json({ error: 'Couldn’t load this card just now. Try again in a moment.', code: 'CARD_UNAVAILABLE' });
  }
});

// One page of the joined card for this reader ({ id, from_name, to_name, sent_on, delivered_on, card | card_reply, note,
// photo, voice }), read from the piece's private stored copy. `own`: the reader wrote it (never covered, also while it
// waits or is sealed for the other person). A sealed card shows no note, signature, photo or voice.
async function exchangePage(row, { own, readerId, zone, people, now }) {
  const sealed = holidayCards.isCard(row) && !own && holidayCards.isSealed(row, now);
  const { payload } = !sealed && row.object_id ? await mailObjects.readPayload(row.object_id) : { payload: null };
  const withStored = { ...row, card_signature: holidayCards.signatureOf(payload), card_media: holidayCards.mediaOf(payload),
    card_photo_covered: own ? false : undefined };
  if (holidayCards.isCard(row) && !own && withStored.card_media?.photo) {
    withStored.card_photo_covered = await cardMedia.photoCovered(readerId, row.sender_user_id);
  }
  // Its writer reads the delivery it was sent for, as Sent does; its reader, when it was in their mailbox.
  const deliveredAt = own ? holidayCards.usualDelivery(row) : row.delivered_at;
  const delivered = deliveredAt && Date.parse(deliveredAt) <= now.getTime();
  const card = holidayCards.isCard(row) ? holidayCards.cardView(withStored, now) : null;
  return {
    id: row.id,
    from_name: people.get(String(row.sender_user_id))?.displayName || row.sender_display || null,
    to_name: people.get(String(row.recipient_user_id))?.displayName || row.mail_extracted?.card?.to_name
      || row.mail_extracted?.card_reply?.to_name || null,
    sent_on: row.created_at ? mailDelivery.localDate(new Date(row.created_at), zone) : null,
    delivered_on: delivered ? mailDelivery.localDate(new Date(deliveredAt), zone) : null,
    ...(card ? { card } : { card_reply: holidayCards.replyView(withStored) }),
    note: sealed ? null : (payload?.body?.content || ''),
    photo: card?.photo || null,
    voice: card?.voice || null,
  };
}

/**
 * GET /api/mailbox/cards/:id/exchange  (`:id`: the card, or the reply to it)
 * The joined card (memories contract section 5): { original, reply, pending_reply, can_reply, reply_controls,
 * reply_refusal }. `original` is the card as this reader may see it (null once they shredded it, or its row is gone);
 * `reply` the reply as they may see it (its writer always, its reader once it arrived); `pending_reply` only its writer's
 * own while it waits. `can_reply` says whether to offer "Write back" (the card's recipient, an open card, no reply yet,
 * replies switched on), and `reply_refusal` why not, in the server's words, when there's a reason to say. Note only:
 * `reply_controls` offers no photo or voice. Never whether, or when, the other person opened, kept or shredded
 * anything. Needs only `mailbox`. Anyone else: 404.
 */
router.get('/cards/:id/exchange', verifyToken, async (req, res) => {
  if (!sentOn()) return sendCardsOff(res);
  const userId = req.user.id;
  const { id } = req.params;
  const notHere = () => res.status(404).json({ error: 'This card isn’t here any more.', code: 'CARD_NOT_FOUND' });
  if (!UUID_REGEX.test(id)) return notHere();
  try {
    const now = new Date();
    const asked = await mailRow(id);
    if (!asked || (!holidayCards.isCard(asked) && !holidayCards.isReply(asked))) return notHere();
    const cardId = holidayCards.isReply(asked) ? asked.mail_extracted.card_reply.card_id : asked.id;
    const [originalRow, replyRow] = holidayCards.isReply(asked)
      ? [await mailRow(cardId), asked]
      : [asked, await mailRow(holidayCards.replyRowId(asked.id))];
    const original = originalRow && holidayCards.isCard(originalRow) ? originalRow : null;
    const theReply = replyRow && holidayCards.isReply(replyRow) && String(replyRow.mail_extracted.card_reply.card_id) === String(cardId)
      ? replyRow : null;
    const me = String(userId);
    const wroteCard = original && String(original.sender_user_id) === me;
    const gotCard = original && String(original.recipient_user_id) === me;
    const wroteReply = theReply && String(theReply.sender_user_id) === me;
    const gotReply = theReply && String(theReply.recipient_user_id) === me;
    if (!wroteCard && !gotCard && !wroteReply && !gotReply) return notHere();

    const arrived = (row) => Boolean(row.delivered_at) && Date.parse(row.delivered_at) <= now.getTime();
    const live = (row) => row.escrow_status !== 'withdrawn';
    // The card: its writer's always (Sent); its reader's once it arrived, until they shred it, and never after a block that
    // came before it arrived.
    const showCard = original && live(original) && (wroteCard
      || (gotCard && arrived(original) && !original.deleted_at && !(await cardMedia.blockedBeforeDelivery(original))));
    // The reply: its writer's always; its reader's once it arrived, until they shred it, never after an earlier block.
    const showReply = theReply && live(theReply) && (wroteReply
      || (gotReply && arrived(theReply) && !theReply.deleted_at && !(await cardMedia.blockedBeforeDelivery(theReply))));
    if (!showCard && !showReply && !(gotCard && original && live(original))) return notHere();

    const zone = (await mailDelivery.personTimeZone(userId)) || mailDelivery.FALLBACK_TIME_ZONE;
    // Whoever wrote a page signed it; whoever it went to is named as this reader reads them.
    const [readers, writers] = await Promise.all([
      loadChatPeople([original?.recipient_user_id, theReply?.recipient_user_id]),
      loadChatPeople([original?.sender_user_id, theReply?.sender_user_id], { because: 'signedMail' }),
    ]);
    const people = new Map([...readers, ...writers]);
    const page = (row, own) => exchangePage(row, { own, readerId: userId, zone, people, now });

    let canReply = false;
    let replyRefusal = null;
    if (gotCard && repliesOn()) {
      if (theReply) {
        replyRefusal = { code: 'CARD_REPLY_EXISTS', error: 'You’ve already written back to this card.' };
      } else if (replyRow) {
        // A reply a block withdrew keeps the card's one reply (a withdrawn send stays withdrawn), also after an unblock.
        replyRefusal = replyCantWrite().body;
      } else if (!showCard) {
        replyRefusal = replyNotHere().body;
      } else {
        const refusal = await replyOpenRefusal(original, userId, now);
        if (refusal) replyRefusal = { code: refusal.body.code, error: refusal.body.error };
        else canReply = true;
      }
    }
    return res.json({
      original: showCard ? await page(original, Boolean(wroteCard)) : null,
      reply: showReply ? await page(theReply, Boolean(wroteReply)) : null,
      pending_reply: wroteReply && live(theReply) && replySummary(theReply, now).status === 'waiting'
        ? (({ id: rid, arrives_on: on, take_back_until: until, can_take_back: can }) =>
          ({ id: rid, arrives_on: on, take_back_until: until, can_take_back: can }))(replySummary(theReply, now)) : null,
      can_reply: canReply,
      reply_controls: { photo: false, voice: false },
      reply_refusal: replyRefusal,
    });
  } catch (err) {
    logger.error('Card exchange read error', { error: err.message, mailId: id, userId });
    return res.status(503).json({ error: 'Couldn’t open this card just now. Try again in a moment.', code: 'MAIL_UNAVAILABLE' });
  }
});

/**
 * POST /api/mailbox/cards/:id/email-again
 * "Email it again" on a card by email whose email didn't go out (Sent's email_status 'retrying' or 'failed';
 * services/cardEmail): one more try now, at most once a minute. 200 { emailed: true } once the mail server took it,
 * 503 CARD_EMAIL_FAILED when it didn't (the card keeps waiting; they can take it back and the stamp comes back), or 409
 * with what happened meanwhile, in take-back's words.
 */
router.post('/cards/:id/email-again', verifyToken, async (req, res) => {
  if (!sentOn()) return sendCardsOff(res);
  const senderId = req.user.id;
  const { id } = req.params;
  const notHere = () => res.status(404).json({ error: 'This card isn’t here any more.', code: 'CARD_NOT_FOUND' });
  if (!UUID_REGEX.test(id)) return notHere();
  try {
    const mail = await cardEmail.cardRow(id);
    if (!mail || String(mail.sender_user_id) !== String(senderId) || !holidayCards.isCard(mail)
      || holidayCards.isByLink(mail) || !mail.escrow_recipient_contact) return notHere();
    const now = new Date();
    const tooLate = (row) => {
      if (row.escrow_status === 'withdrawn') return res.status(409).json({ error: 'You took this card back.', code: 'CARD_TAKEN_BACK' });
      if (holidayCards.sentStatus(row, now) === 'expired') return res.status(409).json({ error: cardReturnedWords(row), code: 'CARD_ALREADY_SENT' });
      return res.status(409).json({ error: 'They already have your card.', code: 'CARD_ALREADY_SENT' });
    };
    if (mail.escrow_status !== 'pending' || holidayCards.sentStatus(mail, now) === 'expired') return tooLate(mail);
    const email = mail.mail_extracted?.card?.email;
    if (!email || email.state === 'sent') return res.status(409).json({ error: 'We already emailed them.', code: 'CARD_EMAILED' });
    // Set for a later 7 a.m. or Christmas morning: it goes then (Sent says when); it can be taken back until it's opened.
    if (email.state === 'scheduled' && Date.parse(email.send_at) > now.getTime()) {
      return res.status(409).json({ error: 'This card’s email goes at the time you chose. You can take it back before then.', code: 'CARD_EMAIL_SCHEDULED' });
    }
    if (now.getTime() - Date.parse(email.at || mail.created_at) < 60 * 1000) {
      return res.status(429).json({ error: 'We just tried. Try again in a minute.', code: 'CARD_EMAIL_BUSY' });
    }
    const result = await cardEmail.deliver(mail);
    if (result.sent) {
      logger.info('Card email sent again by hand', { mailId: id, senderId });
      return res.json({ emailed: true });
    }
    if (result.skipped) {
      const fresh = await cardEmail.cardRow(id);
      if (!fresh || fresh.escrow_status !== 'pending') return fresh ? tooLate(fresh) : notHere();
      if (fresh.mail_extracted?.card?.email?.state === 'sent') return res.json({ emailed: true });
      return res.status(429).json({ error: 'We’re emailing them now. Check again in a minute.', code: 'CARD_EMAIL_BUSY' });
    }
    return res.status(503).json({
      error: `We still couldn’t email them. Check the address, try again later, or take the card back${
        mailStamps.enabled(senderId) ? ' and your stamp comes back' : ''}.`,
      code: 'CARD_EMAIL_FAILED',
    });
  } catch (err) {
    logger.error('Card email-again error', { error: err.message, mailId: id, userId: senderId });
    return res.status(503).json({ error: 'Couldn’t email them just now. Try again in a moment.', code: 'CARD_UNAVAILABLE' });
  }
});

// ============================================================
// SENT (launch key mailbox; services/holidayCards sentPiece)
// ============================================================
// Personal letters and Christmas cards, newest first. Recipient reading/filing activity stays private.
// Sent remains available with mailbox on when seasonal sending closes. Declared before GET /:id.

const SENT_SELECT = 'id, created_at, delivered_at, escrow_status, escrow_expires_at, escrow_recipient_contact, recipient_user_id, recipient_home_id, sender_display, object_id, mail_extracted, subject, display_title';
const sentOn = () => areLaunchFeaturesEnabled(['mailbox']);
// Sent's opt-in for cards a block withdrew (holidayCards.notDeliveredOf): ?include=not_delivered.
const includesNotDelivered = (req) => String(req.query.include || '').split(',').map((v) => v.trim()).includes('not_delivered');
const sentNotFound = (res) => res.status(404).json({ error: 'This mail isn’t here any more.', code: 'SENT_NOT_FOUND' });

// Sent's paging cursor: the last card's sent time, exactly as stored, and its id.
const sentCursor = (mail) => Buffer.from(`${mail.created_at}|${mail.id}`).toString('base64url');
function readSentCursor(value) {
  const [at, id] = Buffer.from(String(value), 'base64url').toString('utf8').split('|');
  return isIsoTime(at) && UUID_REGEX.test(id || '') ? { at, id } : null;
}

// What sentPiece needs for each card: the name on its envelope (the sender's Local Profile, as the recipient sees it),
// the name it went to (by email: the masked address, or whoever claimed it as neighbors see them) and the clock its days
// are told by (the recipient's; the sender's own for a card by email nobody has claimed). A letter to a Home itself
// went to "their household" ("your household" for the sender's own Home), which the apps say whole, never as a name.
async function sentContexts(rows, userId) {
  const claimers = rows.filter((mail) => mail.recipient_user_id)
    .map((mail) => mail.recipient_user_id);
  const people = await loadChatPeople([userId, ...claimers]);
  const recipients = [...new Set(rows.filter((mail) => mail.recipient_user_id).map((mail) => String(mail.recipient_user_id)))];
  const zones = new Map(await Promise.all([userId, ...recipients].map(async (id) =>
    [String(id), (await mailDelivery.personTimeZone(id)) || mailDelivery.FALLBACK_TIME_ZONE])));
  const toHousehold = (mail) => !mail.recipient_user_id && Boolean(mail.recipient_home_id);
  const ownHomes = new Set(rows.some(toHousehold) ? (await getAccessibleHomeIds(userId)).map(String) : []);
  // Cards that travel (card_travel): their journeys, one read for the page; Sent still loads without them.
  const travels = rows.some((mail) => mail.mail_extracted?.card?.travel)
    ? await cardTravel.sentViews(rows).catch((err) => {
      logger.warn('Sent journeys not read', { userId, error: err.message });
      return new Map();
    })
    : new Map();
  // Someone who opened it with a code may have no name yet: their stand-in ("Pantopus member") isn't one, so the
  // address it went to stays.
  const claimerName = (mail) => {
    const shown = people.get(String(mail.recipient_user_id))?.displayName;
    return shown && shown !== 'Pantopus member' ? shown : null;
  };
  return rows.map((mail) => ({
    toName: (mail.escrow_status === 'claimed' && claimerName(mail))
      || mail.mail_extracted?.card?.to_name
      || mail.mail_extracted?.card?.withdrawn?.to_name
      || (mail.escrow_recipient_contact ? maskContact(mail.escrow_recipient_contact) : null)
      || people.get(String(mail.recipient_user_id))?.displayName
      || (toHousehold(mail) ? `${ownHomes.has(String(mail.recipient_home_id)) ? 'your' : 'their'} household` : 'them'),
    toHousehold: toHousehold(mail),
    senderName: people.get(String(userId))?.displayName || mail.sender_display || 'Someone',
    zone: zones.get(String(mail.recipient_user_id || userId)),
    travel: travels.get(mail.id) || null,
  }));
}

/**
 * GET /api/mailbox/sent?before=<cursor>&limit=<1..50, default 25>[&include=not_delivered]
 * Sent: the cards this person sent, newest first ({ items, next }; `next` is the cursor for the page after, or null).
 * Never the recipient's ids, address or time zone, nor anything they did with a card. With include=not_delivered
 * (apps that know the status ask for it; older ones would read it as delivered), a card a block withdrew before it was
 * delivered is listed too, with status 'not_delivered' ("Couldn't be delivered"), its picture and the name it went to,
 * and nothing of when or why.
 */
router.get('/sent', verifyToken, async (req, res) => {
  if (!sentOn()) return sendCardsOff(res);
  const userId = req.user.id;
  const asked = Number.parseInt(req.query.limit, 10);
  const limit = Number.isNaN(asked) ? 25 : Math.min(50, Math.max(1, asked));
  const cursor = req.query.before === undefined ? null : readSentCursor(req.query.before);
  if (req.query.before !== undefined && !cursor) {
    return res.status(400).json({ error: 'That part of Sent is out of date. Open Sent again.', code: 'SENT_CURSOR_INVALID' });
  }
  try {
    const now = new Date();
    let query = holidayCards.sentCards(userId, SENT_SELECT, undefined, { notDelivered: includesNotDelivered(req) });
    if (cursor) query = query.or(`created_at.lt."${cursor.at}",and(created_at.eq."${cursor.at}",id.lt.${cursor.id})`);
    const { data, error } = await query.order('created_at', { ascending: false }).order('id', { ascending: false })
      .limit(limit + 1);
    if (error) throw new Error(error.message);
    const page = (data || []).slice(0, limit);
    // A photo card's own photo in its frame for its row (the card round; holidayCardMedia.frontThumbs), never covered.
    const [contexts, frontThumbs] = await Promise.all([sentContexts(page, userId),
      cardMedia.frontThumbs(page, { readerId: userId, own: true, now })]);
    return res.json({
      items: page.map((mail, i) => holidayCards.sentPiece(mail, { ...contexts[i], frontThumb: frontThumbs.get(mail.id) || null, now })),
      next: (data || []).length > limit ? sentCursor(page[page.length - 1]) : null,
    });
  } catch (err) {
    logger.error('Sent read error', { error: err.message, userId });
    return res.status(503).json({ error: 'Couldn’t load what you’ve sent. Try again in a moment.', code: 'MAIL_UNAVAILABLE' });
  }
});

/**
 * GET /api/mailbox/sent/:id
 * One card in its sender's Sent: the Sent piece with the sender's own note (also while it's sealed for the other person)
 * and its trail. Anyone else gets not found, as does a card taken back.
 */
router.get('/sent/:id', verifyToken, async (req, res) => {
  if (!sentOn()) return sendCardsOff(res);
  const userId = req.user.id;
  const { id } = req.params;
  if (!UUID_REGEX.test(id)) return sentNotFound(res);
  try {
    const now = new Date();
    const { data: mail, error } = await holidayCards.sentCards(userId, `${SENT_SELECT}, content`, undefined,
      { notDelivered: includesNotDelivered(req) }).eq('id', id).maybeSingle();
    if (error) throw new Error(error.message);
    if (!mail) return sentNotFound(res);
    // Cards keep their note only in private storage; legacy letters may use inline content.
    const { metadata, payload } = mail.object_id ? await mailObjects.readPayload(mail.object_id) : { payload: null };
    const content = [payload?.body?.content, payload?.content, mail.content].find((value) => typeof value === 'string') || '';
    const format = [payload?.body?.payload?.bodyFormat, payload?.objectFormat, metadata?.format]
      .find((value) => CONTENT_RENDER_FORMATS.includes(value)) || mailObjects.storedFormat(content);
    const [context] = await sentContexts([mail], userId);
    const piece = holidayCards.sentPiece(mail, { ...context, now });
    return res.json({ item: {
      ...piece,
      // Their own signature, photo and voice, like their own note, also while it's sealed for the other person, and never
      // covered; the photo and voice open through GET /sent/:id/card-media/:fileId.
      ...(holidayCards.isCard(mail) ? { card: { ...piece.card, signature: holidayCards.signatureOf(payload),
        ...holidayCards.mediaView({ card_media: holidayCards.mediaOf(payload), card_photo_covered: false }, false) } } : {}),
      note: holidayCards.isCard(mail) ? (payload?.body?.content || '') : (mailObjects.textContent(content, format) || ''),
      trail: holidayCards.sentTrail(mail, { ...context, now }),
    } });
  } catch (err) {
    logger.error('Sent card read error', { error: err.message, mailId: id, userId });
    return res.status(503).json({ error: 'Couldn’t open your mail just now. Try again in a moment.', code: 'MAIL_UNAVAILABLE' });
  }
});

/**
 * GET /api/mailbox/sent/:id/card-media/:fileId
 * The photo or voice on a card the caller sent (Sent and Look it over): its bytes, private and no-store, also while it
 * waits or is sealed for the other person. Never covered. Anyone else, or a card taken back: 404. Needs only `mailbox`.
 */
router.get('/sent/:id/card-media/:fileId', verifyToken, async (req, res) => {
  res.set('Cache-Control', 'private, no-store');
  if (!sentOn()) return sendCardsOff(res);
  const userId = req.user.id;
  const { id } = req.params;
  if (!UUID_REGEX.test(id)) return cardMedia.notFound(res);
  try {
    const { data: mail, error } = await holidayCards.sentCards(userId, 'id, mail_extracted').eq('id', id).maybeSingle();
    if (error) throw new Error(error.message);
    if (!mail || !holidayCards.isCard(mail)) return cardMedia.notFound(res);
    const file = await cardMedia.boundFile(req.params.fileId, mail.id);
    return file ? await cardMedia.send(req, res, file) : cardMedia.notFound(res);
  } catch (err) {
    logger.error('Sent card media error', { error: err.message, mailId: id, userId });
    if (!res.headersSent) return res.status(503).json({ error: 'Couldn’t open it just now. Try again in a moment.', code: 'CARD_MEDIA_UNAVAILABLE' });
    return undefined;
  }
});

router.get('/:id', verifyToken, async (req, res) => {
  try {
    const { id } = req.params;
    const userId = req.user.id;

    const { data: mail, error } = await supabaseAdmin
      .from('Mail')
      .select(`
        *,
        sender:sender_user_id (
          id,
          username,
          name
        )
      `)
      .eq('id', id)
      .single();

    // A deleted letter still opens for the members who could see it, so its
    // notice can offer Restore; a dismissed one says so too. Past its 30 days
    // to restore it, it's gone for them. A Home letter for someone who hasn't
    // proven the address answers 403 MAIL_HOME_NEEDS_PROOF; anything else they
    // can't open is not found (it doesn't say it exists).
    const gone = !error && restoreWindowOver(mail);
    if (error || !mail || gone || !(await canAccessMail(mail, userId, { includeDeleted: true }))) {
      return sendMailUnavailable(res, error || gone ? null : mail, userId);
    }
    mail.removed = await removedMailInfo(mail);

    if (holidayCards.isSealed(mail)) {
      // A Christmas card sealed until Christmas morning: its note stays here until then (services/holidayCards).
      Object.assign(mail, holidayCards.sealedView(mail));
    } else if (mail.object_id) {
      const objectData = await getMailObjectPayload(mail.object_id);
      if (objectData) {
        mail.object = objectData.metadata;
        const payloadBodyFormat = objectData.payload?.body?.payload?.bodyFormat;
        const payloadObjectFormat = objectData.payload?.objectFormat;
        const metadataFormat = objectData.metadata?.format;
        const contentFormatCandidate = [payloadBodyFormat, payloadObjectFormat, metadataFormat]
          .find((value) => typeof value === 'string' && CONTENT_RENDER_FORMATS.includes(value));
        mail.content_format = contentFormatCandidate || 'plain_text';

        if (objectData.payload) {
          const bodyContent =
            objectData.payload?.body?.content ||
            objectData.payload?.content;
          const objectAttachments =
            objectData.payload?.envelope?.attachments ||
            objectData.payload?.attachments;

          if (typeof bodyContent === 'string' && bodyContent.length > 0) {
            mail.content = bodyContent;
          }
          // A card's signature, photo and voice, for its card view (mailPiece.present reads them there and drops these
          // fields). The photo stays covered unless the reader is the sender's connection (memories contract section 10).
          // A reply's signature too, for its reply view.
          if (holidayCards.isReply(mail)) mail.card_signature = holidayCards.signatureOf(objectData.payload);
          if (holidayCards.isCard(mail)) {
            mail.card_signature = holidayCards.signatureOf(objectData.payload);
            mail.card_media = holidayCards.mediaOf(objectData.payload);
            if (mail.card_media?.photo) mail.card_photo_covered = await cardMedia.photoCovered(userId, mail.sender_user_id);
            // Whether they joined for this card (the card round, Wave 4.1): the apps then hold their other notices.
            if (await holidayCards.joinedFor(mail, userId)) mail.card_joined_for = true;
            // "Send a thank-you card" on a Christmas card they received, while one can be sent (Wave 5).
            mail.card_send_thank_you = await holidayCards.sendThankYou(mail, userId);
          }
          if ((!mail.attachments || mail.attachments.length === 0) && Array.isArray(objectAttachments)) {
            mail.attachments = objectAttachments;
          }
        }
      }
    } else {
      mail.content_format = mailObjects.storedFormat(mail.content);
    }
    mail.content_text = mailObjects.textContent(mail.content, mail.content_format);

    mail.links = await getMailLinksSafely(mail.id);
    // What the piece encloses, private ones included; each opens through GET /:id/enclosures/:enclosureId (SRV-4).
    mail.enclosures = mailEnclosures.listFor(mail, mail.attachments);

    // "Pantopus read this for you": the kept note, or one made now on this first open (never for a removed piece;
    // a failure leaves no note).
    if (!mail.removed && !mailPiece.summaryOf(mail)) {
      const note = await mailSummaries.ensureSummary(mail, userId, { may: () => aiSetting.mayStartByItself(req) });
      if (note) mail.mail_extracted = { ...(mail.mail_extracted || {}), summary: note.text };
      if (note && !mailPiece.keyFacts(mail.key_facts).length) mail.key_facts = note.key_facts;
    }

    const timeZone = (await mailDelivery.personTimeZone(userId)) || mailDelivery.FALLBACK_TIME_ZONE;
    // A card that travels (card_travel): its postmarks, miles and pass-ons, for the person it went to.
    await cardTravel.attachReaderView(mail, userId);
    res.json({ mail: await attachInvoices(await mailPiece.withBundleLabels(mailPiece.present(presentMailSender(await nameMailSender(mail, userId), userId), { timeZone }))) });

  } catch (err) {
    logger.error('Mail fetch error', { error: err.message, mailId: req.params.id });
    res.status(500).json({ error: "Couldn't open this mail. Try again in a moment.", code: 'MAIL_UNAVAILABLE' });
  }
});

/**
 * GET /api/mailbox/:id/enclosures/:enclosureId
 * A short-lived link to one enclosure of a piece the caller may read: { url, expires_at } (Mail tab, SRV-4). A
 * private enclosure's link is signed for a few minutes; ask again once it expires. An older piece's enclosure is its
 * address as it was stored (expires_at null).
 */
router.get('/:id/enclosures/:enclosureId', verifyToken, async (req, res) => {
  res.set('Cache-Control', 'private, no-store');
  try {
    const userId = req.user.id;
    const { data: mail, error } = await supabaseAdmin.from('Mail').select('*').eq('id', req.params.id).maybeSingle();
    if (error || !mail || !(await canAccessMail(mail, userId))) {
      return sendMailUnavailable(res, error ? null : mail, userId);
    }
    let objectAttachments = null;
    if (mail.object_id) {
      const objectData = await getMailObjectPayload(mail.object_id);
      objectAttachments = objectData?.payload?.envelope?.attachments || objectData?.payload?.attachments || null;
    }
    const link = await mailEnclosures.linkFor(mail, req.params.enclosureId, objectAttachments);
    if (!link) {
      return res.status(404).json({ error: "This letter doesn't have that enclosure.", code: 'ENCLOSURE_NOT_FOUND' });
    }
    return res.json(link);
  } catch (err) {
    logger.error('Enclosure link error', { error: err.message, mailId: req.params.id });
    return res.status(503).json({ error: "Couldn't open this file just now. Try again in a moment.", code: 'ENCLOSURE_UNAVAILABLE' });
  }
});

/**
 * GET /api/mailbox/:id/card-media/:fileId
 * The photo or voice on a card the caller received (memories contract section 4): its bytes, private and no-store, a
 * voice also by byte range. Only the card's own recipient, once it's delivered and its seal has lifted, and never when a
 * block between the two came before it was delivered (section 8). Anything else answers 404 and says nothing of it.
 * Needs only `mailbox`: turning sending off never hides what was delivered. Apps keep what they download in their
 * account's own cache and clear it on sign-out.
 */
router.get('/:id/card-media/:fileId', verifyToken, async (req, res) => {
  res.set('Cache-Control', 'private, no-store');
  if (!sentOn()) return sendCardsOff(res);
  const userId = req.user.id;
  const { id } = req.params;
  if (!UUID_REGEX.test(id)) return cardMedia.notFound(res);
  try {
    const { data: mail, error } = await supabaseAdmin.from('Mail')
      .select('id, sender_user_id, recipient_user_id, recipient_home_id, deleted_at, delivered_at, mail_extracted')
      .eq('id', id).maybeSingle();
    if (error) throw new Error(error.message);
    if (!mail || !holidayCards.isCard(mail) || String(mail.recipient_user_id) !== String(userId)
      || !(await canAccessMail(mail, userId)) || holidayCards.isSealed(mail)
      || await cardMedia.blockedBeforeDelivery(mail)) {
      return cardMedia.notFound(res);
    }
    const file = await cardMedia.boundFile(req.params.fileId, mail.id);
    // A covered photo card's photo is read only after their tap: their list and mantel draw it from then on.
    if (file) await cardMedia.noteUncovered(mail, userId, file);
    return file ? await cardMedia.send(req, res, file) : cardMedia.notFound(res);
  } catch (err) {
    logger.error('Card media read error', { error: err.message, mailId: id, userId });
    if (!res.headersSent) return res.status(503).json({ error: 'Couldn’t open it just now. Try again in a moment.', code: 'CARD_MEDIA_UNAVAILABLE' });
    return undefined;
  }
});

router.get('/:id/links', verifyToken, async (req, res) => {
  try {
    const { id } = req.params;
    const userId = req.user.id;

    const { data: mail, error: fetchError } = await supabaseAdmin
      .from('Mail')
      .select('id, recipient_user_id, recipient_home_id')
      .eq('id', id)
      .single();

    if (fetchError || !mail) {
      return res.status(404).json({ error: 'Mail not found' });
    }

    const allowed = await canAccessMail(mail, userId);
    if (!allowed) {
      return res.status(403).json({ error: 'You do not have access to this mail' });
    }

    const links = await getMailLinksSafely(id);
    res.json({ links });
  } catch (err) {
    logger.error('Mail link fetch error', { error: err.message, mailId: req.params.id });
    res.status(500).json({ error: 'Failed to fetch mail links' });
  }
});

// The Home record each link target type names.
const MAIL_LINK_TARGET_TABLES = { bill: 'HomeBill', issue: 'HomeIssue', package: 'HomePackage', document: 'HomeDocument', task: 'HomeTask' };

router.post('/:id/links', verifyToken, validate(createMailLinkSchema), async (req, res) => {
  try {
    const { id } = req.params;
    const userId = req.user.id;
    const { targetType, targetId, createdBy = 'user' } = req.body;

    const [{ data: mail, error: fetchError }, { data: target, error: targetError }, homeIds] = await Promise.all([
      supabaseAdmin
        .from('Mail')
        .select('id, recipient_user_id, recipient_home_id')
        .eq('id', id)
        .single(),
      supabaseAdmin.from(MAIL_LINK_TARGET_TABLES[targetType]).select('home_id').eq('id', targetId).maybeSingle(),
      getAccessibleHomeIds(userId),
    ]);

    if (fetchError || !mail) {
      return res.status(404).json({ error: 'Mail not found' });
    }

    const allowed = await canAccessMail(mail, userId);
    if (!allowed) {
      return res.status(403).json({ error: 'You do not have access to this mail' });
    }

    // A letter links only to a record of a Home whose mail the caller reads, and a Home letter only to its own Home's.
    if (targetError) throw new Error(targetError.message);
    if (!target || !homeIds.includes(target.home_id)
      || (mail.recipient_home_id && target.home_id !== mail.recipient_home_id)) {
      return res.status(404).json({ error: 'Link target not found' });
    }

    const link = await upsertMailLink({
      mailId: id,
      targetType,
      targetId,
      createdBy
    });

    if (!link) {
      return res.status(503).json({ error: 'MailLink migration not applied yet' });
    }

    res.status(201).json({
      message: 'Mail link created',
      link
    });
  } catch (err) {
    logger.error('Mail link create error', { error: err.message, mailId: req.params.id, userId: req.user.id });
    res.status(500).json({ error: 'Failed to create mail link' });
  }
});

/**
 * GET /api/mailbox/:id/object
 * Get object metadata + payload for a single mail item
 */
router.get('/:id/object', verifyToken, async (req, res) => {
  try {
    const { id } = req.params;
    const userId = req.user.id;

    const { data: mail, error } = await supabaseAdmin
      .from('Mail')
      .select('id, object_id, recipient_user_id, recipient_home_id, sender_user_id, sender_entity_id, sender_business_name, mail_extracted')
      .eq('id', id)
      .single();

    if (error || !mail) {
      return res.status(404).json({ error: 'Mail not found' });
    }

    const allowed = await canAccessMail(mail, userId);
    if (!allowed) {
      return res.status(403).json({ error: 'You do not have access to this mail' });
    }

    if (!mail.object_id) {
      return res.status(404).json({ error: 'No digital object found for this mail' });
    }
    if (holidayCards.isSealed(mail)) {
      return res.status(423).json({ error: 'This card opens on Christmas morning.', code: 'CARD_SEALED' });
    }

    const objectData = await getMailObjectPayload(mail.object_id);
    if (!objectData) {
      return res.status(404).json({ error: 'Mail object not found' });
    }
    await mailPrivateMedia.signLetterVoice(objectData.payload);

    // A letter sent as a business: see presentMailSender.
    const hideSender = sentAsBusiness(mail) && String(mail.sender_user_id) !== String(userId);
    res.json({
      object: hideSender ? objectForRecipient(objectData.metadata, mail.sender_entity_id || null) : objectData.metadata,
      payload: hideSender ? payloadForRecipient(objectData.payload, mail.sender_entity_id || null) : objectData.payload
    });
  } catch (err) {
    logger.error('Mail object fetch error', { error: err.message, mailId: req.params.id });
    res.status(500).json({ error: 'Failed to fetch mail object' });
  }
});

/**
 * POST /api/mailbox/send
 * Send mail (letter, ad, notice, etc)
 */
router.post('/send', verifyToken, validate(sendMailSchema), async (req, res) => {
  try {
    const senderId = req.user.id;
    let normalizedPayload;

    // A voice postscript the sender keeps privately goes into the letter as its reference, signed again for each reader
    // (services/mailPrivateMedia); an older public address is kept as sent.
    const voice = req.body?.object?.payload?.voicePostscriptUri;
    if (voice) {
      try {
        const reference = await mailPrivateMedia.referenceFor(voice, senderId, 'voice_postscript');
        if (reference) req.body.object.payload.voicePostscriptUri = reference;
      } catch (voiceErr) {
        return res.status(voiceErr.status || 503).json({ error: voiceErr.message, code: voiceErr.status === 400 ? 'MAIL_SEND_INVALID' : 'MAIL_UNAVAILABLE' });
      }
    }

    try {
      normalizedPayload = normalizeSendMailPayload(req.body, senderId);
    } catch (normalizeErr) {
      return res.status(400).json({ error: normalizeErr.message || "This mail can't be sent as it is. Check it and try again.", code: 'MAIL_SEND_INVALID' });
    }
    // The row's quick-access copy (mail_extracted) never carries the private reference: lists answer that copy unsigned.
    if (mailPrivateMedia.isReference(normalizedPayload.extractedData?.voicePostscriptUri)) {
      delete normalizedPayload.extractedData.voicePostscriptUri;
    }

    const {
      recipientUserId,
      recipientHomeId,
      deliveryTargetType,
      deliveryTargetId,
      addressHomeId,
      attnUserId,
      attnLabel,
      deliveryVisibility,
      deliverableType,
      displayTitle,
      previewText,
      primaryAction,
      actionRequired,
      ackRequired,
      ackStatus,
      extractedData,
      outcomes,
      type,
      subject,
      content,
      attachments,
      senderBusinessName: requestedSenderBusinessName,
      senderAddress,
      payoutAmount,
      category,
      tags,
      priority,
      expiresAt,
      objectPayload
    } = normalizedPayload;

    // Resolve sender identity once for consistent storage/display.
    // The client's senderBusinessName is only a request: see resolveSenderBusiness.
    const senderBusiness = await resolveSenderBusiness(senderId, requestedSenderBusinessName);
    const senderBusinessName = senderBusiness ? senderBusiness.name : null;
    objectPayload.envelope.senderBusinessName = senderBusinessName;
    // A letter in the sender's own name names them as neighbors see them (their Local Profile), in the email or text
    // and the notices it sends and in sender_display; the mailbox names the sender again whenever the letter is read.
    const senderDisplayName = (senderBusinessName || await signedName(senderId, null)).trim();
    const senderTrust = senderBusiness?.verified ? 'verified_business' : 'pantopus_user';

    // A person writes letters: nobody can dress one up as a bill or notice, give it a made-up return address, or
    // pay for it to be read (an ad's payout). Those come from a business.
    if (!senderBusiness) {
      if (!PERSON_MAIL_TYPES.has(type)) {
        return res.status(400).json({ error: 'Only a business can send bills, notices or ads.', code: 'MAIL_TYPE_NOT_ALLOWED' });
      }
      if (payoutAmount) {
        return res.status(400).json({ error: 'Only a business can pay people to read its mail.', code: 'MAIL_PAYOUT_NOT_ALLOWED' });
      }
    }
    const senderReturnAddress = senderBusiness ? (senderAddress || null) : null;
    objectPayload.envelope.senderAddress = senderReturnAddress;

    // ── Non-user escrow path ──────────────────────────────────
    const escrowContact = normalizeEscrowContact(req.body.recipientEmail || req.body.recipientPhone || null);
    const isEscrowSend = escrowContact && !recipientUserId && !recipientHomeId;

    const senderHasVerifiedHome = await hasVerifiedSenderHome(senderId);
    if (!senderHasVerifiedHome) {
      logger.info('Mailbox send blocked: sender home verification required', {
        senderId,
        recipientUserId: recipientUserId || null,
        recipientHomeId: recipientHomeId || null,
        addressHomeId: addressHomeId || null,
        deliveryTargetType: deliveryTargetType || null,
      });
      return sendHomeVerificationRequired(res);
    }

    if (isEscrowSend) {
      // Launch cuts #8 and #10: a letter to someone who isn't on Pantopus is a surface of both, and its page
      // (web /open) is hidden until both are on.
      if (!areLaunchFeaturesEnabled(['mailbox', 'mail_extras'])) {
        return res.status(403).json({ error: 'This isn\u2019t available yet.', code: 'MAIL_EXTRAS_UNAVAILABLE' });
      }

      // Pantopus emails or texts the person about it, so only a letter goes to someone who isn't on Pantopus: never
      // an ad, bill, notice or promotion to an address the sender typed in.
      if (type !== 'letter') {
        return res.status(400).json({ error: 'Only a letter can go to someone who isn’t on Pantopus yet.', code: 'MAIL_TYPE_NOT_ALLOWED' });
      }

      // A letter to a phone number is only ever announced by a text. Without a way to text, nobody would learn of it.
      if (!req.body.recipientEmail && !smsService.isAvailable()) {
        return res.status(422).json({ error: 'Pantopus can’t send texts yet, so they wouldn’t hear about your letter. Use their email address instead.', code: 'MAIL_TEXT_UNAVAILABLE' });
      }

      // Rate limit check
      const rateCheck = await checkEscrowRateLimits(senderId, escrowContact);
      if (!rateCheck.allowed) {
        return res.status(429).json({ error: rateCheck.reason, code: 'MAIL_SEND_LIMIT' });
      }

      // Generate unique claim token
      const escrowClaimToken = crypto.randomBytes(32).toString('hex');
      const escrowExpiresAt = new Date(Date.now() + ESCROW_EXPIRY_DAYS * 24 * 60 * 60 * 1000).toISOString();

      // Create mail object (S3) if applicable
      let objectResult = null;
      try {
        objectResult = await createMailObject({ senderId, businessId: senderBusiness?.id || null, objectPayload });
      } catch (objectErr) {
        logger.warn('Escrow mail object creation fallback to inline', { senderId, error: objectErr.message });
      }

      const contentExcerpt = buildMailExcerpt(content);

      const escrowMailData = {
        recipient_user_id: null,
        recipient_home_id: null,
        sender_user_id: senderId,
        // The business the letter is from (null: the sender's own letter); recipients see it, never the person.
        sender_entity_id: senderBusiness?.id || null,
        sender_display: senderDisplayName,
        sender_trust: senderTrust,
        sender_business_name: senderBusinessName || null,
        sender_address: senderReturnAddress,
        type,
        subject: subject || null,
        // Search uses this existing text column; the private object remains the
        // authoritative formatted letter. Keep previews in their own columns.
        content,
        attachments: attachments || [],
        payout_amount: payoutAmount || null,
        category: category || null,
        tags: tags || [],
        priority: priority || 'normal',
        expires_at: expiresAt || null,
        object_id: objectResult?.objectId || null,
        content_excerpt: contentExcerpt,
        mail_type: deliverableType,
        display_title: displayTitle || null,
        preview_text: previewText || contentExcerpt,
        primary_action: primaryAction || 'open',
        action_required: actionRequired,
        ack_required: ackRequired,
        ack_status: ackStatus,
        delivery_target_type: null,
        delivery_target_id: null,
        recipient_type: null,
        recipient_id: null,
        address_id: null,
        address_home_id: null,
        attn_user_id: null,
        attn_label: null,
        delivery_visibility: null,
        // NOT NULL DEFAULT '{}': null failed the insert.
        mail_extracted: extractedData || {},
        // Escrow-specific fields
        escrow_recipient_contact: escrowContact,
        escrow_status: 'pending',
        escrow_expires_at: escrowExpiresAt,
        escrow_claim_token_hash: hashClaimToken(escrowClaimToken),
      };

      const { data: escrowMail, error: escrowError } = await insertMailWithCompatibility(escrowMailData);

      if (escrowError) {
        if (escrowError.message === 'MAIL_RECIPIENT_UNAVAILABLE') {
          await removeCardObject(objectResult?.objectId);
          return res.status(403).json({ error: 'This person can’t receive your mail.', code: 'MAIL_RECIPIENT_UNAVAILABLE' });
        }
        logger.error('Error creating escrowed mail', { error: escrowError.message, senderId });
        return res.status(500).json({ error: "Couldn't send this mail. Try again in a moment.", code: 'MAIL_UNAVAILABLE' });
      }

      // The recipient's email address or phone number stays out of the log.
      logger.info('Escrowed mail created', {
        mailId: escrowMail.id,
        type,
        senderId,
        escrowExpiresAt,
      });

      // ── Notify non-user recipient (non-blocking) ────────────
      const claimLink = escrowClaimLink(escrowMail.id, escrowClaimToken);
      (async () => {
        // Launch cuts #8 and #10: no email or text about a letter goes to anyone while writing letters
        // (mail_extras) or the mailbox is off.
        if (skipForLaunchCut(['mailbox', 'mail_extras'], 'escrowLetterNotice')) return;
        try {
          if (req.body.recipientEmail) {
            const sent = await emailService.sendLetterWaitingEmail({
              toEmail: escrowContact,
              senderName: senderDisplayName,
              claimLink,
              expiresAt: escrowExpiresAt,
            });
            if (!sent?.success) {
              logger.warn('Escrow letter email not delivered', { mailId: escrowMail.id, error: sent?.error || null });
            }
          } else {
            const until = new Date(escrowExpiresAt).toLocaleDateString('en-US', { month: 'long', day: 'numeric', timeZone: 'UTC' });
            const sent = await smsService.sendSms({
              to: escrowContact,
              body: `${senderDisplayName} sent you a letter on Pantopus. Open it by ${until}: ${claimLink}`,
            });
            if (!sent?.success) logger.warn('Escrow letter text not delivered', { mailId: escrowMail.id, error: sent?.error || null });
          }
        } catch (notifErr) {
          logger.warn('Escrow notification failed (non-blocking)', {
            error: notifErr.message,
            mailId: escrowMail.id,
          });
        }
      })();

      return res.status(201).json({
        message: 'Mail sent successfully (escrowed for non-user recipient)',
        mail: {
          id: escrowMail.id,
          type: escrowMail.type,
          subject: escrowMail.subject,
          mailType: escrowMail.mail_type || null,
          displayTitle: escrowMail.display_title || escrowMail.subject || null,
          previewText: escrowMail.preview_text || null,
          primaryAction: escrowMail.primary_action || null,
          actionRequired: Boolean(escrowMail.action_required),
          escrowStatus: 'pending',
          escrowExpiresAt: escrowExpiresAt,
          createdAt: escrowMail.created_at,
          objectId: objectResult?.objectId || escrowMail.object_id || null,
        },
      });
    }

    // Launch cut #8 (Mail extras): writing to someone else is a mail extra. With it off, the only letters anyone
    // sends go to themself or to their own Home with nobody else's name on it (the residency letter's copy).
    const otherPeople = [...new Set([recipientUserId, attnUserId].filter((id) => id && id !== senderId))];
    if (otherPeople.length && !areLaunchFeaturesEnabled('mail_extras')) {
      return res.status(403).json({ error: 'This isn’t available yet.', code: 'MAIL_EXTRAS_UNAVAILABLE' });
    }

    // Nobody mails a person who blocked them, or whom they blocked.
    for (const otherUserId of otherPeople) {
      try {
        if (await isBlocked(senderId, otherUserId)) {
          return res.status(403).json({ error: 'You can’t send mail to this person.', code: 'MAIL_RECIPIENT_BLOCKED' });
        }
      } catch (blockErr) {
        if (blockErr.code !== 'BLOCK_CHECK_UNAVAILABLE') throw blockErr;
        return res.status(503).json({ error: blockErr.message, code: blockErr.code });
      }
    }

    // Validate recipient exists
    if (recipientUserId) {
      const { data: user } = await supabaseAdmin
        .from('User')
        .select('id')
        .eq('id', recipientUserId)
        .single();

      if (!user) {
        return res.status(404).json({ error: 'We couldn\u2019t find that person. They may have deactivated their account.', code: 'MAIL_RECIPIENT_NOT_FOUND' });
      }
    }

    let addressHome = null;
    if (addressHomeId) {
      const homeAccess = await hasHomeAccess(addressHomeId, senderId);
      if (!homeAccess.home) {
        return res.status(404).json({ error: 'That home address wasn\u2019t found. It may have been removed.', code: 'MAIL_HOME_NOT_FOUND' });
      }
      if (!homeAccess.allowed) {
        logger.info('Mailbox send blocked: destination address not allowed', {
          senderId,
          addressHomeId,
          recipientUserId: recipientUserId || null,
          deliveryTargetType: deliveryTargetType || null,
        });
        return res.status(403).json({
          error: 'You don\u2019t have permission to send mail to this address.',
          code: 'MAILBOX_DESTINATION_ADDRESS_FORBIDDEN',
        });
      }
      addressHome = homeAccess.home;
    }

    if (recipientHomeId && !addressHomeId) {
      const homeAccess = await hasHomeAccess(recipientHomeId, senderId);
      if (!homeAccess.home) {
        return res.status(404).json({ error: 'That home wasn\u2019t found. It may have been removed.', code: 'MAIL_HOME_NOT_FOUND' });
      }
      if (!homeAccess.allowed) {
        logger.info('Mailbox send blocked: destination home not allowed', {
          senderId,
          recipientHomeId,
          recipientUserId: recipientUserId || null,
          deliveryTargetType: deliveryTargetType || null,
        });
        return res.status(403).json({
          error: 'You don\u2019t have permission to send mail to this home.',
          code: 'MAILBOX_DESTINATION_HOME_FORBIDDEN',
        });
      }
      addressHome = homeAccess.home;
    }

    if (deliveryTargetType === 'user' && addressHomeId && recipientUserId) {
      const linkedToHome = await isUserLinkedToHome(addressHome, recipientUserId);
      if (!linkedToHome) {
        return res.status(400).json({
          error: 'That person doesn\u2019t live at the selected home address.',
          code: 'MAIL_RECIPIENT_NOT_AT_HOME',
        });
      }
    }

    // A Home letter's attention person must be able to open this Home's mail
    // (the Home mail rule). Otherwise an attn_only letter was stored for nobody,
    // or failed the attention foreign key when the person's account was gone.
    if (deliveryTargetType === 'home' && attnUserId) {
      const attnHomeIds = await trustedHomeIdsOrThrow(attnUserId);
      if (!addressHome || !attnHomeIds.includes(addressHome.id)) {
        return res.status(400).json({
          error: 'That person doesn\u2019t live at the selected home address.',
          code: 'MAIL_RECIPIENT_NOT_AT_HOME',
        });
      }
    }

    // Check user preferences if sending ad
    if (type === 'ad' && recipientUserId) {
      const prefs = await getUserPreferences(recipientUserId);
      if (prefs && !prefs.receive_ads) {
        return res.status(400).json({ error: 'This person has opted out of receiving ads.', code: 'MAIL_ADS_OPTED_OUT' });
      }
    }
    // A household's own say (Wave E, HomeMailPreferences): local offers turned off, or this sender stopped. A Home
    // with no preferences row (every Home until its household sets one) refuses nothing.
    if (type === 'ad' && recipientHomeId) {
      // eslint-disable-next-line global-require
      const { homeRefusesBusiness } = require('../services/mailCampaigns/homePreferences');
      if (await homeRefusesBusiness(recipientHomeId, senderBusiness?.id || senderId)) {
        return res.status(400).json({ error: 'This household has opted out of receiving ads.', code: 'MAIL_ADS_OPTED_OUT' });
      }
    }

    if (type === 'letter' && (await lettersInLastDay(senderId)) >= LETTERS_PER_DAY) return letterDailyLimit(res);

    let objectResult = null;
    try {
      objectResult = await createMailObject({
        senderId,
        businessId: senderBusiness?.id || null,
        objectPayload
      });
    } catch (objectErr) {
      logger.warn('Mail object creation fallback to inline', {
        senderId,
        error: objectErr.message
      });
    }

    const contentExcerpt = buildMailExcerpt(content);

    const mailData = {
      recipient_user_id: recipientUserId || null,
      recipient_home_id: recipientHomeId || null,
      sender_user_id: senderId,
      // The business the letter is from (null: the sender's own letter); recipients see it, never the person.
      sender_entity_id: senderBusiness?.id || null,
      sender_display: senderDisplayName,
      sender_trust: senderTrust,
      sender_business_name: senderBusinessName || null,
      sender_address: senderReturnAddress,
      type,
      subject: subject || null,
      content,
      attachments: attachments || [],
      payout_amount: payoutAmount || null,
      category: category || null,
      tags: tags || [],
      priority: priority || 'normal',
      expires_at: expiresAt || null,
      object_id: objectResult?.objectId || null,
      content_excerpt: contentExcerpt,
      mail_type: deliverableType,
      display_title: displayTitle || null,
      preview_text: previewText || contentExcerpt,
      primary_action: primaryAction || 'open',
      action_required: actionRequired,
      ack_required: ackRequired,
      ack_status: ackStatus,
      delivery_target_type: deliveryTargetType,
      delivery_target_id: deliveryTargetId,
      recipient_type: deliveryTargetType,
      recipient_id: deliveryTargetId,
      // Mail for a Home is Home mail. Left to the column default ('personal'), a household letter had no personal
      // recipient and sat outside the Home drawer, so the Mailbox drawers (native apps) listed it for nobody.
      drawer: deliveryTargetType === 'home' ? 'home' : 'personal',
      address_id: addressHomeId || recipientHomeId || null,
      address_home_id: addressHomeId || recipientHomeId || null,
      attn_user_id: attnUserId || null,
      attn_label: attnLabel || null,
      delivery_visibility: deliveryVisibility || null,
      // The column is NOT NULL DEFAULT '{}'. null failed the insert, and the
      // compatibility retry then stored the letter without its sender, delivery,
      // attention and visibility fields.
      mail_extracted: extractedData || {}
    };

    const { data: mail, error } = await insertMailWithCompatibility(mailData);

    if (error) {
      if (error.message === 'MAIL_RECIPIENT_UNAVAILABLE') {
        await removeCardObject(objectResult?.objectId);
        return res.status(403).json({ error: 'This person can’t receive your mail.', code: 'MAIL_RECIPIENT_UNAVAILABLE' });
      }
      logger.error('Error sending mail', { error: error.message, senderId });
      return res.status(500).json({ error: "Couldn't send this mail. Try again in a moment.", code: 'MAIL_UNAVAILABLE' });
    }

    // Letters sent at the same moment each counted the ones before them only. Once more with this one stored: past the
    // limit it goes again, before anybody hears of it.
    if (type === 'letter' && (await lettersInLastDay(senderId)) > LETTERS_PER_DAY) {
      const { error: removeError } = await supabaseAdmin.from('Mail').delete().eq('id', mail.id);
      if (removeError) throw new Error(removeError.message);
      await removeCardObject(objectResult?.objectId);
      return letterDailyLimit(res);
    }

    let fanoutLinks = [];
    const fanoutFailed = [];
    const fanoutHomeId = addressHomeId || recipientHomeId || null;
    // Fan out for home-targeted mail, or for user-targeted mail with outcome-based
    // fan-out triggers (save_to_records, create_task, pay_now) when a home is known
    const hasOutcomeFanout = outcomes.some(o =>
      ['save_to_records', 'create_task', 'pay_now'].includes(o)
    );
    const shouldAutoFanout = fanoutHomeId && (
      (deliveryTargetType === 'home') || hasOutcomeFanout
    );
    if (shouldAutoFanout) {
      try {
        fanoutLinks = await autoFanoutMailTargets({
          mail,
          homeId: fanoutHomeId,
          senderId,
          outcomes,
          failed: fanoutFailed,
        });
      } catch (fanoutErr) {
        fanoutFailed.push('home_records');
        logger.warn('Mailbox fanout failed', {
          mailId: mail.id,
          senderId,
          homeId: fanoutHomeId,
          error: fanoutErr.message
        });
      }
    }

    logger.info('Mail sent', {
      mailId: mail.id,
      type,
      senderId,
      recipientUserId,
      recipientHomeId,
      addressHomeId: addressHomeId || recipientHomeId || null,
      deliveryTargetType,
      fanoutLinkCount: fanoutLinks.length
    });

    // ── Notify recipient (non-blocking) ──────────────────────
    // Determine who to notify: the attn user, the direct recipient, or
    // all household members for home-targeted mail.
    const tracking = normalizedPayload.objectPayload?.tracking || {};
    const mailIntent = tracking.mailIntent || null;

    // ── Log compose analytics event (non-blocking) ──────────
    const composePayload = normalizedPayload.objectPayload?.body?.payload || {};
    logMailEvent('mail_composed_send', mail.id, senderId, {
      mailType: type,
      mailIntent,
      ceremonyTier: tracking.ceremonyTier || null,
      hasVoicePostscript: Boolean(composePayload.voicePostscriptUri),
      hasPhoto: Array.isArray(attachments) && attachments.some(a => /\.(jpe?g|png|gif|webp|heic)$/i.test(a)),
      outcomeTypes: outcomes,
      recipientIsOnPantopus: Boolean(recipientUserId),
      inkSelection: composePayload.inkSelection || null,
      stationeryTheme: composePayload.stationeryTheme || null,
    });

    // Fire-and-forget: fetch sender name + home address, then notify. Only a
    // special delivery is told now; a piece in the morning round is told in
    // the morning notice with the rest of that day's mail (SRV-1).
    (async () => {
      try {
        if (!mail.special_delivery) return;
        const senderName = senderDisplayName;

        // Fetch home address if available
        let homeAddress = null;
        const homeId = addressHomeId || recipientHomeId;
        if (homeId) {
          const { data: home } = await supabaseAdmin
            .from('Home')
            .select('city, state')
            .eq('id', homeId)
            .single();
          if (home) {
            homeAddress = [home.city, home.state].filter(Boolean).join(', ');
          }
        }

        // Extract vendor name (for package_pickup, stored in subject)
        const vendorName = mailIntent === 'package_pickup' ? (subject || null) : null;

        // Determine notification recipients
        const notifyUserIds = [];

        if (deliveryTargetType === 'home' && (addressHomeId || recipientHomeId)) {
          // Home-targeted mail: notify the household members, except the
          // sender, who may open this letter (canAccessMail: a trusted member
          // whom the Home mail rule shows it; M01). The notice carries the
          // sender and, for a bill, the amount.
          const { data: occupants } = await supabaseAdmin
            .from('HomeOccupancy')
            .select('user_id')
            .eq('home_id', addressHomeId || recipientHomeId)
            .eq('is_active', true).or(notEndedYet());

          if (occupants) {
            for (const occ of occupants) {
              if (occ.user_id !== senderId && await canAccessMail(mail, occ.user_id)) {
                notifyUserIds.push(occ.user_id);
              }
            }
          }
        } else if (recipientUserId && recipientUserId !== senderId) {
          notifyUserIds.push(recipientUserId);
        }

        // Send notification to each recipient
        for (const userId of notifyUserIds) {
          await notificationService.notifyMailDelivered({
            recipientUserId: userId,
            senderName,
            mailId: mail.id,
            mailIntent,
            mailType: type,
            address: homeAddress,
            amount: payoutAmount != null ? payoutAmount : undefined,
            vendorName,
            special: true,
          });
        }
      } catch (notifErr) {
        logger.warn('Mail delivery notification failed (non-blocking)', {
          error: notifErr.message,
          mailId: mail.id,
        });
      }
    })();

    res.status(201).json({
      message: 'Mail sent successfully',
      fanoutLinks,
      // Home records (bill, document, package, task) the letter was meant to add but could not.
      fanoutFailed,
      mail: {
        id: mail.id,
        type: mail.type,
        subject: mail.subject,
        mailType: mail.mail_type || null,
        displayTitle: mail.display_title || mail.subject || null,
        previewText: mail.preview_text || null,
        primaryAction: mail.primary_action || null,
        actionRequired: Boolean(mail.action_required),
        recipientUserId: mail.recipient_user_id,
        recipientHomeId: mail.recipient_home_id,
        addressHomeId: mail.address_home_id || null,
        deliveryTargetType: mail.delivery_target_type || null,
        deliveryTargetId: mail.delivery_target_id || null,
        attnUserId: mail.attn_user_id || null,
        attnLabel: mail.attn_label || null,
        deliveryVisibility: mail.delivery_visibility || null,
        // The business the letter went out as (null: the sender's own name), so compose can tell a dropped choice.
        senderBusinessName: mail.sender_business_name || null,
        links: fanoutLinks,
        createdAt: mail.created_at,
        objectId: objectResult?.objectId || mail.object_id || null
      }
    });

  } catch (err) {
    logger.error('Mail send error', { error: err.message, userId: req.user.id });
    res.status(500).json({ error: "Couldn't send this mail. Try again in a moment.", code: 'MAIL_UNAVAILABLE' });
  }
});

// ============================================================
// ESCROW CLAIM ENDPOINTS
// ============================================================

// The reader's own time zone, as their page says it (`tz`, `time_zone`): only for a card that opens on a day by their own
// clock (services/cardOccasions). Anything that isn't a zone is none, and the card then goes by its sender's clock.
const readerZone = (value) => (typeof value === 'string' && value && value.length <= 64 && guestZone(value) === value ? value : null);

/**
 * GET /api/mailbox/claim/:mailId?token=…&tz=…
 * Public (no sign-in): what the link in a letter's email or text opens (the web app's /open/:mailId page). It shows
 * who the letter is from and its preview, never the letter itself, which the person reads once it is in their
 * mailbox (POST /claim/:mailId). A Christmas card shows its front, the stock picture the sender picked (`card.front`,
 * null while it's sealed until Christmas), never its note, signature, photo or voice. A letter sent as a business
 * shows the business, never the person who sent it.
 */
router.get('/claim/:mailId', async (req, res) => {
  try {
    const { mailId } = req.params;
    const { token } = req.query;
    if (!UUID_REGEX.test(mailId) || typeof token !== 'string' || !token) return sendClaimLinkInvalid(res);

    const { data: mail, error } = await supabaseAdmin
      .from('Mail')
      .select('id, sender_user_id, sender_entity_id, sender_business_name, sender_display, sender_trust, type, subject, content_excerpt, preview_text, display_title, mail_type, primary_action, ack_required, escrow_recipient_contact, escrow_status, escrow_claim_token, escrow_claim_token_hash, escrow_expires_at, created_at, mail_extracted')
      .eq('id', mailId)
      .maybeSingle();
    if (error) {
      logger.error('Escrow claim preview read failed', { error: error.message, mailId });
      return res.status(500).json({ error: 'Failed to open this letter' });
    }
    if (!mail || !claimTokenMatches(mail, token)) return sendClaimLinkInvalid(res);

    const closed = closedEscrowReason(mail);
    if (closed) return res.status(closed.status).json({ error: closed.error, code: closed.code, card: closed.card });

    let sender;
    if (sentAsBusiness(mail)) {
      sender = { ...claimPageSender(mail), senderKind: 'business' };
    } else {
      // The sender as neighbors see them (their Local Profile), like the email that brought the person here.
      sender = { ...(await claimPagePerson(mail.sender_user_id, mail.sender_display)), senderKind: 'person' };
    }

    // Build outcome description
    let outcomeDescription = null;
    if (mail.primary_action === 'pay' || mail.mail_type === 'bill') {
      outcomeDescription = 'Payment requested';
    } else if (mail.ack_required) {
      outcomeDescription = 'Acknowledgement required';
    }

    // The preview (140 characters) ends at a whole word, with an ellipsis when the letter goes on.
    let previewText = mail.preview_text || mail.content_excerpt || null;
    if (previewText && (mail.content_excerpt || '').length > previewText.length) {
      previewText = `${previewText.replace(/\s+\S*$/, '')}…`;
    }
    // A Christmas card shows its front (the stock picture, unless it's sealed until Christmas), never its note.
    const card = holidayCards.isCard(mail) ? mail.mail_extracted.card : null;
    // The card round (cardImprovementsOn): a sealed card's page stops saying sealed once its Christmas morning has
    // passed, and says whether it opens without signing in and the name on its envelope. Off: as before the round.
    const improved = cardImprovementsOn();
    const now = new Date();
    const zone = readerZone(req.query.tz);
    const occasion = card ? cardOccasions.occasionOf(card.occasion) : null;
    const answer = occasion ? cardOccasions.occasions().find((o) => o.kind === occasion.reply) : null;
    const cardSealed = card ? (improved || occasion ? isCardEscrowSealed(mail, now, zone) : card.arrival === 'sealed_christmas') : false;
    if (card) previewText = null;
    // A travelling card (card_travel): its envelope's postmarks and how far it came, towns and dates only (Part 7).
    const travel = card?.travel ? await cardTravel.linkView(mail.id).catch(() => null) : null;
    // Counted signed out, so a ceiling, not people. The web's /open page reads this twice per visit: once from its server
    // (no Origin, Node's own user agent) to pick its share picture, which is also all a link-preview robot causes, and
    // once from the browser. That first read is marked `web_server`, so the report can leave it out.
    if (card) {
      const webServer = !req.get('origin') && /^(node|undici)\b/i.test(String(req.get('user-agent') || ''));
      if (pageSeenDue(`${mail.id}:${webServer ? 'server' : 'reader'}`)) {
        void recordFunnelEvent('card_page_seen', { meta: { via: cardVia(mail), sealed: cardSealed, ...cardOccasionMeta(mail),
          ...(webServer ? { web_server: true } : {}) } });
      }
    }

    const toName = card && improved ? guestEnvelopeName(card) : null;
    return res.json({
      // The page draws the round's experience only from an answer that says so (absent while it is off).
      ...(improved ? { improved: true } : {}),
      mail: {
        id: mail.id,
        senderName: sender.senderName,
        senderVerified: sender.senderVerified,
        senderKind: sender.senderKind,
        subject: card ? holidayCards.subjectOf(card) : (mail.subject || mail.display_title || null),
        previewText,
        mailType: mail.mail_type || mail.type || null,
        outcomeDescription,
        card: card ? { holiday: card.holiday || holidayCards.SEASON.holiday, year: card.year || holidayCards.SEASON.year,
          // A thank-you card: what it is, its name, the line under its picture and its envelope (none on a Christmas card).
          ...holidayCards.kindFields(card),
          sealed: cardSealed,
          ...(improved && cardSealed && card.sealed_until ? { sealed_until: holidayCards.sealLifts(card, zone) } : {}),
          // A card for another day opens here and is never saved to a mailbox (web_only). `now` is this server's clock, so
          // the page counts down right on a phone whose clock is wrong; `send`: the page to make its sender one back on,
          // while there is one and it's open (a birthday card is answered with thanks). `opens_day`: the day its seal lifts.
          // Which red envelope it is: its outside, which its reader is handed while it's shut.
          ...(occasion?.blessings ? { face: card.design } : {}),
          ...(occasion ? { web_only: true, now: now.toISOString(), ...(cardSealed && card.sealed_day ? { opens_day: card.sealed_day } : {}),
            ...(answer && cardGuestSendOn() && cardOccasions.sendingWindow(answer, zone || mailDelivery.FALLBACK_TIME_ZONE, now) === 'open'
              ? { send: `/cards/${answer.slug}` } : {}) } : {}),
          front: cardLinkFront(card, cardSealed),
          ...(improved ? { guest_open: cardTableOn() && cardGuestOpenEnabled() } : {}),
          ...(toName ? { to_name: toName } : {}),
          // Made before signing up: the page says its sender typed their own name, and offers "Report this card".
          ...(holidayCards.isGuestCard(mail) ? { guest: true } : {}),
          // The person reading it can send one of their own without an account (POST /cards/guest).
          ...(cardGuestSendOn() ? { guest_send: true } : {}),
          ...(card.by_link ? { by_link: true } : {}),
          ...(travel ? { travel } : {}) } : null,
        // The address or number to sign in with, masked as in the sender's expiry notice. A card by link went to none.
        sentTo: card?.by_link ? '' : maskContact(mail.escrow_recipient_contact || ''),
        createdAt: mail.created_at,
        expiresAt: mail.escrow_expires_at,
      },
    });
  } catch (err) {
    logger.error('Escrow claim preview error', { error: err.message, mailId: req.params.mailId });
    return res.status(500).json({ error: 'Server error' });
  }
});

/**
 * GET /api/mailbox/claim/code/:code
 * Public (no sign-in): the card behind a short link (pantopus.com/c/<code>), { mail_id }. The page then opens it as it
 * opens any card's link, with the code as its token. An unknown code answers as a link that doesn't work.
 */
router.get('/claim/code/:code', async (req, res) => {
  res.set('Cache-Control', 'private, no-store');
  const { code } = req.params;
  if (!holidayCards.isGuestCode(code)) return sendClaimLinkInvalid(res);
  try {
    const { data, error } = await supabaseAdmin.from('Mail').select('id').eq('escrow_claim_token_hash', hashClaimToken(code)).limit(1);
    if (error) throw new Error(error.message);
    return data?.length ? res.json({ mail_id: data[0].id }) : sendClaimLinkInvalid(res);
  } catch (err) {
    logger.error('Card code read failed', { error: err.message });
    return res.status(503).json({ error: 'Couldn’t open this card just now. Try again in a moment.', code: 'CARD_UNAVAILABLE' });
  }
});

// Guest opening of a Christmas card from its link or email (explicit human action on /open/:mailId, never on GET so
// link-preview bots and email scanners never read private notes or media). Ordinary letters, bills and sealed cards
// stay gated. Strictly rate-limited per IP and per card.
const CARD_GUEST_OPEN_LIMIT = { error: 'Too many tries right now. Try again in a few minutes.', code: 'CARD_GUEST_LIMIT' };
// By network address, high enough for a houseful on one Wi-Fi opening their New Year cards in the same minute.
const cardGuestOpenNetworkLimiter = rateLimit({ windowMs: 15 * 60 * 1000, max: 120, keyGenerator: clientIpKey, message: CARD_GUEST_OPEN_LIMIT });
// By card: a New Year card sent to a whole family's group chat is opened by all of them at midnight.
const cardGuestOpenCardLimiter = rateLimit({ windowMs: 60 * 60 * 1000, max: 200, keyGenerator: (req) => `guest-open:${req.params.mailId}`, message: CARD_GUEST_OPEN_LIMIT });
// A card's photo, Live Photo clip and voice are counted apart from its opens: each open reads up to three of them, and
// counted together a link several people opened (a family's group chat) stopped opening after the seventh.
// A card with its sender's own picture on the front, in a large family's chat, is read once for each of them who opens it
// and again by whoever saves it.
const cardGuestMediaCardLimiter = rateLimit({ windowMs: 60 * 60 * 1000, max: 400, keyGenerator: (req) => `guest-media:${req.params.mailId}`, message: CARD_GUEST_OPEN_LIMIT });
// The same for one network address: counted with the opens, a family on one Wi-Fi ran out after a few opens of a card
// with a photo, a clip and a voice (four requests each).
const cardGuestMediaNetworkLimiter = rateLimit({ windowMs: 15 * 60 * 1000, max: 120, keyGenerator: clientIpKey, message: CARD_GUEST_OPEN_LIMIT });
const cardGuestOpenSchema = Joi.object({
  token: Joi.string().max(256).required(),
  // The reader's own time zone (readerZone).
  time_zone: Joi.string().allow('', null).max(64),
});
// While the card round is off (cardImprovementsOn) these two routes aren't there, as before it: the request falls
// through to the app's own 404, before any limiter or check answers.
const whileCardRoundOn = (req, res, next) => (cardImprovementsOn() ? next() : next('route'));

/**
 * POST /api/mailbox/claim/:mailId/open  { token, time_zone? }
 * Public (no sign-in): opens a pending Christmas card on the browser table so the recipient can break the wax seal and
 * read the card before deciding to save it or write back. Never opens ordinary letters or bills, and never reads
 * MailObject for a card still sealed until Christmas morning. Photos are always returned covered until tapped.
 */
router.post('/claim/:mailId/open', whileCardRoundOn, cardGuestOpenNetworkLimiter, validate(cardGuestOpenSchema), cardGuestOpenCardLimiter, async (req, res) => {
  res.set('Cache-Control', 'private, no-store');
  res.set('Referrer-Policy', 'no-referrer');
  if (!cardTableOn() || !cardGuestOpenEnabled()) {
    return res.status(404).json({ error: 'Opening without signing in is not available right now.', code: 'CARD_GUEST_OFF' });
  }
  try {
    const { mailId } = req.params;
    const { token } = req.body;
    if (!UUID_REGEX.test(mailId)) return sendClaimLinkInvalid(res);

    const { data: mail, error } = await supabaseAdmin
      .from('Mail')
      .select('id, sender_user_id, sender_entity_id, sender_business_name, sender_display, object_id, escrow_recipient_contact, escrow_status, escrow_claim_token, escrow_claim_token_hash, escrow_expires_at, created_at, mail_extracted')
      .eq('id', mailId)
      .maybeSingle();
    if (error) {
      logger.error('Guest card open read failed', { error: error.message, mailId });
      return res.status(500).json({ error: 'Couldn’t open this card just now. Try again in a moment.' });
    }
    if (!mail || !claimTokenMatches(mail, token)) return sendClaimLinkInvalid(res);

    const closed = closedEscrowReason(mail);
    if (closed) return res.status(closed.status).json({ error: closed.error, code: closed.code, card: closed.card });

    if (!holidayCards.isCard(mail)) {
      return res.status(403).json({ error: 'Sign in to read this letter.', code: 'CARD_GUEST_NOT_CARD' });
    }

    const now = new Date();
    const card = mail.mail_extracted.card;
    const zone = readerZone(req.body.time_zone);
    const sealed = isCardEscrowSealed(mail, now, zone);
    const sender = sentAsBusiness(mail)
      ? { ...claimPageSender(mail), senderKind: 'business' }
      : { ...(await claimPagePerson(mail.sender_user_id, mail.sender_display)), senderKind: 'person' };
    const travel = card?.travel ? await cardTravel.linkView(mail.id).catch(() => null) : null;
    const journeyId = card?.travel?.journey || null;
    const toName = guestEnvelopeName(card);

    if (sealed) {
      // Never read MailObject or expose the chosen picture while sealed until Christmas morning.
      return res.json({
        senderName: sender.senderName,
        toName,
        mailedOn: mail.created_at,
        note: '',
        card: {
          design: '',
          number: null,
          caption: null,
          paper: '#f7f0e2',
          table: null,
          mood: null,
          year: card.year || holidayCards.SEASON.year,
          sealed: true,
          sealed_until: holidayCards.sealLifts(card, zone),
          ...(card.occasion ? { now: now.toISOString() } : {}),
          verse: null,
          signature: null,
          photo: null,
          voice: null,
          ...(travel ? { travel } : {}),
        },
        journey: null,
        by_link: Boolean(card.by_link),
      });
    }

    const { payload } = mail.object_id ? await mailObjects.readPayload(mail.object_id) : { payload: null };
    const note = typeof payload?.body?.content === 'string' ? payload.body.content : '';
    const view = holidayCards.cardView({ ...mail, object_payload: payload, card_photo_covered: true }, now, zone);
    const newAddress = holidayCards.newAddressOf(payload);
    const ownWords = holidayCards.ownWordsOf(payload);
    const blessing = holidayCards.blessingOf(payload);
    logger.info('Card guest opened', { mailId: mail.id, via: cardVia(mail) });
    // Counted at most once a minute per card: whether a link that was shared gets opened.
    if (pageSeenDue(`${mail.id}:opened`)) {
      void recordFunnelEvent('card_opened', { meta: { via: cardVia(mail), ...cardOccasionMeta(mail), ...(holidayCards.isGuestCard(mail) ? { guest: true } : {}) } });
    }

    return res.json({
      senderName: sender.senderName,
      toName,
      mailedOn: mail.created_at,
      note,
      card: {
        ...view,
        sealed: false,
        ...(travel ? { travel } : {}),
        // "We've moved": the address its sender put on it, once it's opened and nowhere before.
        ...(newAddress ? { new_address: newAddress } : {}),
        // What it's for, in its sender's own words, written under the picture: the same.
        ...(ownWords ? { caption: ownWords } : {}),
        // A red envelope's blessing: the same.
        ...(blessing ? { blessing } : {}),
      },
      journey: journeyId,
      by_link: Boolean(card.by_link),
      ...(holidayCards.isGuestCard(mail) ? { guest: true } : {}),
    });
  } catch (err) {
    logger.error('Guest card open error', { error: err.message, mailId: req.params.mailId });
    return res.status(503).json({ error: 'Couldn’t open this card just now. Try again in a moment.' });
  }
});

/**
 * POST /api/mailbox/claim/:mailId/report  { token }
 * Public (no sign-in): "Report this card" on a card made before signing up. No account stands behind such a card, so
 * whoever has its link can close it at once, for everyone, and an admin is told. Its row and private copy stay for them.
 */
router.post('/claim/:mailId/report', cardGuestOpenNetworkLimiter, validate(cardGuestOpenSchema), async (req, res) => {
  res.set('Cache-Control', 'private, no-store');
  const { mailId } = req.params;
  if (!UUID_REGEX.test(mailId)) return sendClaimLinkInvalid(res);
  try {
    const { data: mail, error } = await supabaseAdmin.from('Mail')
      .select('id, escrow_status, escrow_claim_token, escrow_claim_token_hash, mail_extracted').eq('id', mailId).maybeSingle();
    if (error) throw new Error(error.message);
    if (!mail || !claimTokenMatches(mail, req.body.token) || !holidayCards.isGuestCard(mail)) return sendClaimLinkInvalid(res);
    const { data: closed, error: closeError } = await supabaseAdmin.from('Mail')
      .update({ escrow_status: 'withdrawn' }).eq('id', mail.id).eq('escrow_status', 'pending').select('id');
    if (closeError) throw new Error(closeError.message);
    if (closed?.length) {
      await holidayCards.setCardKeys(mail.id, { set: { withdrawn: { reason: 'reported', at: new Date().toISOString() } } });
      logger.warn('Guest card reported', { mailId: mail.id });
      void recordFunnelEvent('card_reported', { meta: { via: 'link', guest: true, ...cardOccasionMeta(mail) } });
      void adminAlerts.notifyGuestCardReported({ mailId: mail.id }).catch(() => {});
    }
    return res.json({ reported: true });
  } catch (err) {
    logger.error('Guest card report error', { error: err.message, mailId });
    return res.status(503).json({ error: 'Couldn’t send your report just now. Try again in a moment.', code: 'CARD_UNAVAILABLE' });
  }
});

/**
 * GET /api/mailbox/claim/:mailId/card-media/:fileId?tz=…
 * Public (token in X-Card-Claim-Token header, never in URL): streams a pending, unsealed Christmas card's photo,
 * Live Photo clip or voice greeting for a guest viewing the card on the browser table, or the picture on a card made
 * without an account (guestCardPhoto; `tz`: its reader's time zone, as for the card itself). Private and no-store.
 */
router.get('/claim/:mailId/card-media/:fileId', whileCardRoundOn, cardGuestMediaNetworkLimiter, cardGuestMediaCardLimiter, async (req, res) => {
  res.set('Cache-Control', 'private, no-store');
  res.set('Referrer-Policy', 'no-referrer');
  if (!cardTableOn() || !cardGuestOpenEnabled()) return cardMedia.notFound(res);
  try {
    const { mailId, fileId } = req.params;
    const token = String(req.get('x-card-claim-token') || '');
    if (!UUID_REGEX.test(mailId) || !token) return cardMedia.notFound(res);

    const { data: mail, error } = await supabaseAdmin
      .from('Mail')
      .select('id, object_id, escrow_status, escrow_claim_token, escrow_claim_token_hash, escrow_expires_at, mail_extracted')
      .eq('id', mailId)
      .maybeSingle();
    if (error || !mail || !claimTokenMatches(mail, token)) return cardMedia.notFound(res);
    if (closedEscrowReason(mail) || !holidayCards.isCard(mail) || isCardEscrowSealed(mail, new Date(), readerZone(req.query.tz))) return cardMedia.notFound(res);

    if (guestCardPhoto.isOn(mail)) {
      const { payload } = mail.object_id ? await mailObjects.readPayload(mail.object_id) : { payload: null };
      const picture = guestCardPhoto.fileOf(mail, payload);
      return picture?.id === fileId ? await cardMedia.send(req, res, picture) : cardMedia.notFound(res);
    }
    const file = cardMedia.memoriesOn() ? await cardMedia.boundFile(fileId, mail.id) : null;
    return file ? await cardMedia.send(req, res, file) : cardMedia.notFound(res);
  } catch (err) {
    logger.error('Guest card media error', { error: err.message, mailId: req.params.mailId });
    if (!res.headersSent) return res.status(503).json({ error: 'Couldn’t open it just now. Try again in a moment.', code: 'CARD_MEDIA_UNAVAILABLE' });
    return undefined;
  }
});

// The one-time code from a letter's page: 10 asks every 15 minutes per network (IP, IPv6 by its /64), links that don't
// work included. Then, only for a link that works (checked first, so nobody without it can use up someone's codes):
// 5 an hour per letter, 5 an hour per address the code goes to, and one every 30 seconds per letter and address while
// the last one is on its way. Each code replaces the one before it.
const MAIL_CODE_LIMIT = { error: 'Too many codes asked for. Try again later, or sign in another way.', code: 'CODE_LIMIT' };
const mailCodeNetworkLimiter = rateLimit({ windowMs: 15 * 60 * 1000, max: 10, keyGenerator: clientIpKey, message: MAIL_CODE_LIMIT });
// The 30-second one first, so asking again too soon doesn't use up the hour's codes.
const mailCodeLetterLimiters = [
  rateLimit({ windowMs: 30 * 1000, max: 1, skipFailedRequests: true, keyGenerator: (req, res) => `just:${req.params.mailId}:${res.locals.codeAddress}`,
    message: { error: 'A code is on its way. Check your email, or ask for a new one in a moment.', code: 'CODE_JUST_SENT' } }),
  rateLimit({ windowMs: 60 * 60 * 1000, max: 5, keyGenerator: (req) => `mail:${req.params.mailId}`, message: MAIL_CODE_LIMIT }),
  rateLimit({ windowMs: 60 * 60 * 1000, max: 5, keyGenerator: (_req, res) => `to:${res.locals.codeAddress}`, message: MAIL_CODE_LIMIT }),
];
const mailCodeSchema = Joi.object({
  token: Joi.string().max(256).required(),
  // A card by link went to no address: the address the person types.
  email: Joi.string().trim().email().max(320).allow('', null),
});

// A card for another day (services/cardOccasions) opens on its link's page and nowhere else, so there is no code to ask
// for and nothing to save.
const sendCardWebOnly = (res) => res.status(409).json({ error: 'This card opens right here on its page. There’s nothing to sign in for.', code: 'CARD_WEB_ONLY', card: true });

// The letter behind a working link that can still be opened, and the address its code goes to (res.locals), before the
// per-letter and per-address limits.
async function codeLetter(req, res, next) {
  try {
    const { mailId } = req.params;
    if (!UUID_REGEX.test(mailId)) return sendClaimLinkInvalid(res);
    const found = await mailClaimCode.letterAndAddress({ mailId, token: req.body.token, email: req.body.email });
    if (found.refusal) return res.status(found.refusal.status).json({ error: found.refusal.error, code: found.refusal.code });
    const closed = closedEscrowReason(found.mail);
    if (closed) return res.status(closed.status).json({ error: closed.error, code: closed.code, card: closed.card });
    if (holidayCards.isWebOnly(found.mail)) return sendCardWebOnly(res);
    res.locals.codeMail = found.mail;
    res.locals.codeAddress = found.address;
    return next();
  } catch (err) {
    logger.error('Mail code letter read failed', { error: err.message, mailId: req.params.mailId });
    return res.status(500).json({ error: 'Couldn’t send your code. Try again in a moment.', code: 'CODE_UNAVAILABLE' });
  }
}

/**
 * POST /api/mailbox/claim/:mailId/code  { token, email? }
 * Public (no sign-in): a one-time code to the address a letter or card waiting on its link was sent to (by link, the
 * address the person types), so they can open it without a password: POST /api/users/mail-code signs them in with it,
 * and POST /claim/:mailId puts it in their mailbox. Answers { sent_to (masked), minutes } whether or not the address has
 * an account. A letter sent by text answers 400 CODE_BY_TEXT (its page keeps signing in and creating an account).
 */
router.post('/claim/:mailId/code', mailCodeNetworkLimiter, validate(mailCodeSchema), codeLetter, mailCodeLetterLimiters, async (req, res) => {
  try {
    const { mailId } = req.params;
    const { codeMail: mail, codeAddress: address } = res.locals;

    const card = holidayCards.isCard(mail);
    const { senderName } = sentAsBusiness(mail) ? claimPageSender(mail) : await claimPagePerson(mail.sender_user_id, mail.sender_display);
    // Email-addressed pieces include a return link that pre-fills the code on /open/:mailId (never auto-submitting on
    // GET), helping mobile in-app browser users who lose their tab when checking email.
    // Part of the card round (cardImprovementsOn): off, the code's email carries no link, as before.
    const returnLinkBase = cardImprovementsOn() && !holidayCards.isByLink(mail) && req.body.token
      ? cardEmail.escrowClaimLink(mail.id, req.body.token)
      : null;
    // A thank-you card's code email names it (mailClaimCode.codeEmail); a Christmas card's is what it was.
    const sent = await mailClaimCode.sendCode({ address, senderName,
      card: (card && holidayCards.kindOf(mail.mail_extracted.card)?.name) || card, mailId, req, returnLinkBase });
    if (sent !== 'sent') {
      return res.status(503).json({
        error: sent === 'unavailable' ? 'Email can’t be sent just now. Try again in a few minutes.' : 'Couldn’t send your code. Try again in a moment.',
        code: 'CODE_UNAVAILABLE',
      });
    }
    logger.info('Mail code sent', { mailId });
    if (card) void recordFunnelEvent('card_code_sent', { meta: { via: cardVia(mail) } });
    return res.json({ sent_to: maskContact(address), minutes: mailClaimCode.CODE_MINUTES });
  } catch (err) {
    logger.error('Mail code error', { error: err.message, mailId: req.params.mailId });
    return res.status(500).json({ error: 'Couldn’t send your code. Try again in a moment.', code: 'CODE_UNAVAILABLE' });
  }
});

/**
 * POST /api/mailbox/claim/:mailId  { token }
 * The signed-in person the letter was sent to puts it in their mailbox: their account's email (or phone number) must
 * be the one the sender typed. A card by link goes to the first account that opens it, whichever that is. The letter
 * arrives as their own, and the sender is told it was opened.
 */
router.post('/claim/:mailId', verifyToken, async (req, res) => {
  try {
    const { mailId } = req.params;
    const token = req.body?.token;
    const claimerId = req.user.id;
    if (!UUID_REGEX.test(mailId) || typeof token !== 'string' || !token) return sendClaimLinkInvalid(res);

    const { data: mail, error } = await supabaseAdmin
      .from('Mail')
      .select('id, sender_user_id, recipient_user_id, type, subject, mail_type, display_title, escrow_recipient_contact, escrow_status, escrow_claim_token, escrow_claim_token_hash, escrow_expires_at, created_at, mail_extracted')
      .eq('id', mailId)
      .maybeSingle();
    if (error) {
      logger.error('Escrow claim read failed', { error: error.message, mailId });
      return res.status(500).json({ error: 'Failed to claim mail' });
    }
    if (!mail || !claimTokenMatches(mail, token)) return sendClaimLinkInvalid(res);

    const byLink = holidayCards.isByLink(mail);
    const claimedAnswer = () => res.json({
      message: 'Mail claimed successfully',
      mail: {
        id: mail.id,
        type: mail.type,
        subject: mail.subject,
        mailType: mail.mail_type || null,
        displayTitle: mail.display_title || mail.subject || null,
        escrowStatus: 'claimed',
      },
    });
    // The person who has this card by link opening its link again (or a lost answer tried again) just gets their card.
    if (byLink && mail.escrow_status === 'claimed' && String(mail.recipient_user_id) === String(claimerId)) return claimedAnswer();

    const closed = closedEscrowReason(mail);
    if (closed) {
      if (closed.code === 'MAIL_EXPIRED' && mail.escrow_status === 'pending') {
        await supabaseAdmin
          .from('Mail')
          .update({ escrow_status: 'expired' })
          .eq('id', mailId)
          .eq('escrow_status', 'pending');
      }
      return res.status(closed.status).json({ error: closed.error, code: closed.code, card: closed.card });
    }
    if (holidayCards.isWebOnly(mail)) return sendCardWebOnly(res);

    if (String(mail.sender_user_id) === String(claimerId)) {
      return res.status(400).json({
        error: byLink ? 'This is your own card. Send the link to the person it’s for.' : 'You sent this letter. It’s waiting for the person you wrote to.',
        code: 'MAIL_OWN_LETTER',
      });
    }

    if (!byLink) {
      // Profile contact fields are editable without proof. Only Auth-confirmed contacts establish ownership.
      const { data: authData, error: claimerError } = await supabaseAdmin.auth.admin.getUserById(claimerId);
      const claimer = authData?.user;
      if (claimerError || !claimer) {
        logger.error('Escrow claimer read failed', { error: claimerError?.message || 'no Auth user', mailId });
        return res.status(500).json({ error: 'Failed to claim mail' });
      }

      const escrowContact = normalizeEscrowContact(mail.escrow_recipient_contact);
      const contactMatches = Boolean(escrowContact) && (
        (claimer.email_confirmed_at && claimer.email && normalizeEscrowContact(claimer.email) === escrowContact) ||
        (claimer.phone_confirmed_at && claimer.phone && normalizeEscrowContact(claimer.phone) === escrowContact));

      if (!contactMatches) {
        return res.status(403).json({
          error: 'This letter was sent to a different email address or phone number. Sign in with the account that uses it.',
          code: 'MAIL_CONTACT_MISMATCH',
        });
      }
    }

    // ── Claim the mail ─────────────────────────────────────────
    // It arrives as the claimer's own letter, for them alone (Personal drawer, attention only), not as mail for
    // everyone at their Home. A Christmas card sealed until Christmas opens on Christmas morning where they live.
    const card = holidayCards.isCard(mail) ? mail.mail_extracted.card : null;
    // A travelling card (card_travel) never comes back to someone it has already been to on its way.
    if (card?.travel?.parent && cardTravel.travelOn()) {
      const tree = cardTravel.journeyTree(await cardTravel.journeyRows(card.travel.journey));
      const own = tree.byId.get(mail.id);
      const heldBy = new Set((own ? cardTravel.chainTo(tree, own) : []).flatMap((row) => [row.sender_user_id, row.recipient_user_id])
        .filter(Boolean).map(String));
      if (heldBy.has(String(claimerId))) {
        return res.status(409).json({ error: 'This card has already been to you. Send the link back so someone else can have it.', code: 'CARD_TRAVEL_BEEN_THERE' });
      }
    }
    let cardFields = {};
    if (card?.arrival === 'sealed_christmas') {
      const zone = (await mailDelivery.personTimeZone(claimerId)) || mailDelivery.FALLBACK_TIME_ZONE;
      const opens = holidayCards.christmasMorning(zone);
      cardFields = { mail_extracted: { ...mail.mail_extracted,
        card: { ...card, sealed_until: opens > new Date() ? opens.toISOString() : null } } };
    }
    const { data: updatedRows, error: updateError } = await supabaseAdmin
      .from('Mail')
      .update({
        ...cardFields,
        escrow_status: 'claimed',
        recipient_user_id: claimerId,
        recipient_home_id: null,
        delivery_target_type: 'user',
        delivery_target_id: claimerId,
        recipient_type: 'user',
        recipient_id: claimerId,
        attn_user_id: claimerId,
        delivery_visibility: 'attn_only',
        drawer: 'personal',
        lifecycle: 'delivered',
        delivered_at: new Date().toISOString(),
      })
      .eq('id', mailId)
      .eq('escrow_status', 'pending')
      .select('id');

    if (updateError) {
      if (updateError.message === 'MAIL_RECIPIENT_UNAVAILABLE') {
        return res.status(404).json({ error: card ? 'This card is no longer available.' : 'This letter is no longer available.', code: 'MAIL_UNAVAILABLE' });
      }
      logger.error('Escrow claim update failed', { error: updateError.message, mailId });
      return res.status(500).json({ error: 'Failed to claim mail' });
    }

    if (!updatedRows || updatedRows.length === 0) {
      // Someone else's claim came first, a moment ago.
      if (byLink) {
        const already = closedEscrowReason({ ...mail, escrow_status: 'claimed' });
        return res.status(already.status).json({ error: already.error, code: already.code, card: already.card });
      }
      return res.status(409).json({ error: 'This letter has already been added to a mailbox.', code: 'MAIL_CLAIMED' });
    }

    logger.info('Escrowed mail claimed', { mailId, claimerId });

    // Tell the sender it was opened (and, for a card that brought someone in, give them their free card)
    (async () => {
      // Counted beside the notice, never before it. A new account: made after the card was sealed (rewardJoin's rule).
      if (card) {
        (async () => {
          const { data: claimer } = await supabaseAdmin.from('User').select('created_at').eq('id', claimerId).maybeSingle();
          await recordFunnelEvent('card_claimed', { userId: claimerId, meta: { via: cardVia(mail),
            new_account: Boolean(claimer && Date.parse(claimer.created_at) > Date.parse(mail.created_at)),
            after: cardTakenAfter(mail.created_at) } });
        })().catch((countErr) => logger.warn('Card claim not counted', { mailId, error: countErr.message }));
      }
      // A card made before signing up has no account to tell, or to give a free card to.
      if (!mail.sender_user_id) {
        if (card?.travel) await cardTravel.reached(mailId);
        return;
      }
      try {
        // The person who opened it, as neighbors see them (their Local Profile).
        // An account made with a letter's code has no name yet (the app asks for one): its stand-in isn't a name to print.
        const shownName = await nameFor(mail.sender_user_id, claimerId, null);
        const claimerName = shownName && shownName !== 'Pantopus member' ? shownName : null;
        // A card that brought in someone new gives its sender a free card (digital stamps on; services/mailStamps).
        const rewarded = card
          ? await mailStamps.rewardJoin({ senderId: mail.sender_user_id, joinerId: claimerId, mailId, sentAt: mail.created_at })
          : false;

        await notificationService.createNotification(card ? {
          userId: mail.sender_user_id,
          type: 'holiday_card_claimed',
          title: `Your ${holidayCards.cardWords(mail.mail_extracted?.card).name} arrived`,
          body: `${byLink ? `${claimerName || 'Someone'} opened your link and has your card.`
            : (claimerName ? `${claimerName} joined Pantopus and has your card.` : 'They joined Pantopus and have your card.')}${
            rewarded ? ' You gained one more free card to send.' : ''}`,
          icon: '✉️',
          link: `/app/mailbox/sent/${mailId}`,
          metadata: { mail_id: mailId, claimer_id: claimerId, ...(rewarded ? { free_card: true } : {}) },
        } : {
          userId: mail.sender_user_id,
          type: 'mail_escrow_claimed',
          title: 'Your mail arrived',
          body: claimerName ? `${claimerName} claimed your letter. It's been delivered to their mailbox.` : 'They opened your letter. It\'s been delivered to their mailbox.',
          icon: '✉️',
          link: `/app/mailbox/sent/${mailId}`,
          metadata: { mail_id: mailId, claimer_id: claimerId },
        });
      } catch (notifErr) {
        logger.warn('Escrow claim notification failed', { error: notifErr.message, mailId });
      }
      // A travelling card (card_travel) reached a town: its towns, and everyone who held it on the way hears.
      if (card?.travel) await cardTravel.reached(mailId);
    })();

    return claimedAnswer();
  } catch (err) {
    logger.error('Escrow claim error', { error: err.message, mailId: req.params.mailId });
    return res.status(500).json({ error: 'Server error' });
  }
});

/**
 * POST /api/mailbox/seed/test-data
 * Seed mailbox items for current user (development only)
 */
router.post('/seed/test-data', verifyToken, async (req, res) => {
  try {
    if (process.env.NODE_ENV === 'production') {
      return res.status(403).json({ error: 'Mailbox seeding is disabled in production' });
    }

    const { error, value } = seedMailboxSchema.validate(req.body, {
      abortEarly: false,
      stripUnknown: true
    });

    if (error) {
      return res.status(400).json({
        error: 'Validation failed',
        details: error.details.map(detail => detail.message)
      });
    }

    const userId = req.user.id;
    const count = value.count;
    const clearExisting = value.clearExisting;

    if (clearExisting) {
      const { error: clearError } = await supabaseAdmin
        .from('Mail')
        .delete()
        .eq('recipient_user_id', userId)
        .contains('tags', ['seed_mailbox']);

      if (clearError) {
        logger.error('Error clearing seeded mailbox data', { error: clearError.message, userId });
        return res.status(500).json({ error: 'Failed to clear seeded mailbox data' });
      }
    }

    const seedData = Array.from({ length: count }, (_, index) => buildSeedMailItem(userId, index));

    const { data: seededMail, error: insertError } = await supabaseAdmin
      .from('Mail')
      .insert(seedData)
      .select('id, type, subject, viewed, archived, starred, payout_amount, created_at');

    if (insertError) {
      logger.error('Error seeding mailbox data', { error: insertError.message, userId, count });
      return res.status(500).json({ error: 'Failed to seed mailbox data' });
    }

    const seeded = seededMail || [];

    res.status(201).json({
      message: 'Mailbox test data created',
      insertedCount: seeded.length,
      summary: {
        unread: seeded.filter(item => !item.viewed && !item.archived).length,
        ads: seeded.filter(item => item.type === 'ad').length,
        starred: seeded.filter(item => item.starred).length
      },
      mail: seeded
    });
  } catch (err) {
    logger.error('Mailbox seed error', { error: err.message, userId: req.user?.id });
    res.status(500).json({ error: 'Failed to seed mailbox data' });
  }
});

/**
 * POST /api/mailbox/:id/read/start
 * Start (or reuse) a read session for analytics
 */
router.post('/:id/read/start', verifyToken, validate(startReadSessionSchema), async (req, res) => {
  try {
    const { id } = req.params;
    const userId = req.user.id;
    const { clientMeta = {} } = req.body;

    // Use the same recipient, Home and delivery rule as the reader itself, and read the letter before counting it read.
    const mail = await readableMail(id, userId);
    if (!mail) return res.status(404).json({ error: 'Mail not found' });
    // A sealed Christmas card isn't read before Christmas morning.
    if (holidayCards.isSealed(mail)) {
      return res.status(423).json({ error: 'This card opens on Christmas morning.', code: 'CARD_SEALED' });
    }
    await mailObjects.hydrateMail(mail);

    const { data, error } = await supabaseAdmin.rpc('open_mail_read_session', {
      p_mail_id: id,
      p_user_id: userId,
      p_client_meta: clientMeta
    });

    if (error) {
      if (error.code === 'PGRST202' || (error.message || '').includes('open_mail_read_session')) {
        return res.status(503).json({
          error: 'Reading is temporarily unavailable. Please try again shortly.'
        });
      }

      logger.error('Error starting mail read session', {
        error: error.message,
        mailId: id,
        userId
      });
      return res.status(500).json({ error: 'Failed to start read session' });
    }

    if (!data?.success) {
      return res.status(400).json({ error: data?.error || 'Failed to start read session' });
    }

    res.json(data);
  } catch (err) {
    logger.error('Read session start error', { error: err.message, mailId: req.params.id });
    res.status(500).json({ error: 'Failed to start read session' });
  }
});

/**
 * POST /api/mailbox/read/:sessionId/close
 * Close a read session and store dwell-time analytics
 */
router.post('/read/:sessionId/close', verifyToken, validate(closeReadSessionSchema), async (req, res) => {
  try {
    const { sessionId } = req.params;
    const userId = req.user.id;
    const {
      activeTimeMs = 0,
      maxScrollPercent = null,
      eventMeta = {}
    } = req.body;

    const { data, error } = await supabaseAdmin.rpc('close_mail_read_session', {
      p_session_id: sessionId,
      p_user_id: userId,
      p_active_time_ms: activeTimeMs,
      p_max_scroll_percent: maxScrollPercent,
      p_event_meta: eventMeta
    });

    if (error) {
      if (error.code === 'PGRST202' || (error.message || '').includes('close_mail_read_session')) {
        return res.status(503).json({
          error: 'Reading is temporarily unavailable. Please try again shortly.'
        });
      }

      logger.error('Error closing mail read session', {
        error: error.message,
        sessionId,
        userId
      });
      return res.status(500).json({ error: 'Failed to close read session' });
    }

    if (!data?.success) {
      return res.status(400).json({ error: data?.error || 'Failed to close read session' });
    }

    res.json(data);
  } catch (err) {
    logger.error('Read session close error', { error: err.message, sessionId: req.params.sessionId });
    res.status(500).json({ error: 'Failed to close read session' });
  }
});

/**
 * PATCH /api/mailbox/:id/view
 * Mark mail as viewed (triggers payout for ads)
 */
router.patch('/:id/view', verifyToken, async (req, res) => {
  try {
    const { id } = req.params;
    const userId = req.user.id;

    // The Mailbox's own rule decides who may open a letter (the caller's own, or a Home letter the Home mail rule shows
    // them), as on every other mailbox route; a deleted letter (recoverable) can't be read or marked until restored.
    // mark_mail_viewed decided by the mailbox.view permission, which only owners have by default, so a household member
    // opening a household letter got 400 and it stayed unread.
    const mail = await readableMail(id, userId);
    if (!mail) return res.status(404).json({ error: 'Mail not found' });
    // A sealed Christmas card isn't read before Christmas morning. Phone builds before cards mark a letter read when it
    // opens; this keeps the card unopened, so it still opens from its envelope then (they leave it unread on an error).
    if (holidayCards.isSealed(mail)) {
      return res.status(423).json({ error: 'This card opens on Christmas morning.', code: 'CARD_SEALED' });
    }

    const { data, error } = await supabaseAdmin.rpc('mark_mail_viewed_by_reader', {
      p_mail_id: id,
      p_user_id: userId
    });

    if (error) {
      logger.error('Error marking mail viewed', { error: error.message, mailId: id });
      return res.status(500).json({ error: 'Failed to mark mail as viewed' });
    }

    if (!data.success) {
      return res.status(400).json({ error: data.error });
    }

    // The phones open a letter through GET /:id and mark it read here. Record the opened time and state the web reader
    // writes (GET /v2/item/:id), so a letter read on a phone shows when it was opened; a piece filed first stays filed.
    // The letter is read either way, so a failed write is only logged.
    const openedAt = data.viewedAt || new Date().toISOString();
    const { error: openedError } = await supabaseAdmin.from('Mail').update({ opened_at: openedAt })
      .eq('id', id).is('opened_at', null).is('deleted_at', null);
    const { error: lifecycleError } = await supabaseAdmin.from('Mail').update({ lifecycle: 'opened' })
      .eq('id', id).is('deleted_at', null).or('lifecycle.is.null,lifecycle.eq.delivered');
    if (openedError || lifecycleError) {
      logger.warn('Mail viewed: opened time not recorded', { mailId: id, error: (openedError || lifecycleError).message });
    }

    logger.info('Mail viewed', { mailId: id, userId, payout: data.payout });

    res.json({
      message: 'Mail marked as viewed',
      alreadyViewed: data.alreadyViewed || false,
      payout: data.payout || 0,
      viewedAt: data.viewedAt
    });

  } catch (err) {
    logger.error('Mail view error', { error: err.message, mailId: req.params.id });
    res.status(500).json({ error: 'Failed to mark mail as viewed' });
  }
});

/**
 * PATCH /api/mailbox/:id/star
 * Toggle star status
 */
router.patch('/:id/star', verifyToken, async (req, res) => {
  try {
    const { id } = req.params;
    const userId = req.user.id;
    const { starred } = req.body;

    // Get current mail
    const { data: mail, error: fetchError } = await supabaseAdmin
      .from('Mail')
      .select('id, starred, recipient_user_id, recipient_home_id')
      .eq('id', id)
      .single();

    if (fetchError || !mail) {
      return res.status(404).json({ error: 'Mail not found' });
    }

    const allowed = await canAccessMail(mail, userId);
    if (!allowed) {
      return res.status(403).json({ error: 'You do not have access to this mail' });
    }

    const { error } = await supabaseAdmin
      .from('Mail')
      .update({ starred: starred !== undefined ? starred : !mail.starred })
      .eq('id', id);

    if (error) {
      logger.error('Error starring mail', { error: error.message, mailId: id });
      return res.status(500).json({ error: 'Failed to star mail' });
    }

    // Record action
    await supabaseAdmin
      .from('MailAction')
      .insert({
        mail_id: id,
        user_id: userId,
        action_type: starred ? 'starred' : 'unstarred'
      });

    res.json({ message: 'Mail starred status updated' });

  } catch (err) {
    logger.error('Mail star error', { error: err.message, mailId: req.params.id });
    res.status(500).json({ error: 'Failed to star mail' });
  }
});

/**
 * PATCH /api/mailbox/:id/archive
 * Archive/unarchive mail
 */
router.patch('/:id/archive', verifyToken, async (req, res) => {
  try {
    const { id } = req.params;
    const userId = req.user.id;
    const { archived } = req.body;

    const { data: mail, error: fetchError } = await supabaseAdmin
      .from('Mail')
      .select('id, archived, recipient_user_id, recipient_home_id')
      .eq('id', id)
      .single();

    if (fetchError || !mail) {
      return res.status(404).json({ error: 'Mail not found' });
    }

    const allowed = await canAccessMail(mail, userId);
    if (!allowed) {
      return res.status(403).json({ error: 'You do not have access to this mail' });
    }

    const { error } = await supabaseAdmin
      .from('Mail')
      .update({ archived: archived !== undefined ? archived : !mail.archived })
      .eq('id', id);

    if (error) {
      logger.error('Error archiving mail', { error: error.message, mailId: id });
      return res.status(500).json({ error: 'Failed to archive mail' });
    }

    // Record action
    await supabaseAdmin
      .from('MailAction')
      .insert({
        mail_id: id,
        user_id: userId,
        action_type: archived ? 'archived' : 'unarchived'
      });

    res.json({ message: 'Mail archived status updated' });

  } catch (err) {
    logger.error('Mail archive error', { error: err.message, mailId: req.params.id });
    res.status(500).json({ error: 'Failed to archive mail' });
  }
});

router.patch('/:id/ack', verifyToken, async (req, res) => {
  try {
    const { id } = req.params;
    const userId = req.user.id;

    const { data: mail, error: fetchError } = await supabaseAdmin
      .from('Mail')
      .select('id, ack_required, ack_status, recipient_user_id, recipient_home_id')
      .eq('id', id)
      .single();

    if (fetchError || !mail) {
      return res.status(404).json({ error: 'Mail not found' });
    }

    const allowed = await canAccessMail(mail, userId);
    if (!allowed) {
      return res.status(403).json({ error: 'You do not have access to this mail' });
    }

    if (!mail.ack_required) {
      return res.status(400).json({ error: 'This mail item does not require acknowledgement' });
    }

    if (mail.ack_status === 'acknowledged') {
      return res.json({
        message: 'Mail already acknowledged',
        ackStatus: 'acknowledged'
      });
    }

    const { error } = await supabaseAdmin
      .from('Mail')
      .update({
        ack_status: 'acknowledged',
        action_required: false
      })
      .eq('id', id);

    if (error) {
      logger.error('Error acknowledging mail', { error: error.message, mailId: id, userId });
      return res.status(500).json({ error: 'Failed to acknowledge mail' });
    }

    try {
      await supabaseAdmin
        .from('MailAction')
        .insert({
          mail_id: id,
          user_id: userId,
          action_type: 'engaged',
          metadata: { type: 'acknowledged' }
        });
    } catch (actionError) {
      logger.warn('Failed to record mail acknowledgement action', {
        mailId: id,
        userId,
        error: actionError?.message
      });
    }

    res.json({
      message: 'Mail acknowledged',
      ackStatus: 'acknowledged'
    });
  } catch (err) {
    logger.error('Mail acknowledge error', { error: err.message, mailId: req.params.id });
    res.status(500).json({ error: 'Failed to acknowledge mail' });
  }
});

/**
 * DELETE /api/mailbox/:id
 * Delete mail. It hides for everyone at once and can be restored for
 * MAIL_RESTORE_DAYS (the nightly purge removes it after that; a card a person
 * sent stays stored for its sender's Sent). The other members who could see a
 * Home letter get a notice that opens it with Restore.
 */
router.delete('/:id', verifyToken, async (req, res) => {
  try {
    const { id } = req.params;
    const userId = req.user.id;

    const { data: mail, error: fetchError } = await supabaseAdmin
      .from('Mail')
      .select('id, recipient_user_id, recipient_home_id, deleted_at')
      .eq('id', id)
      .single();

    if (fetchError || !mail || mail.deleted_at) {
      return res.status(404).json({ error: 'Mail not found' });
    }

    const allowed = await canAccessMail(mail, userId);
    if (!allowed) {
      return res.status(403).json({ error: 'You do not have access to this mail' });
    }

    const deletedAt = new Date().toISOString();
    const { data: deleted, error } = await supabaseAdmin
      .from('Mail')
      .update({ deleted_at: deletedAt, deleted_by: userId })
      .eq('id', id)
      .is('deleted_at', null)
      .select('id');

    if (error) {
      logger.error('Error deleting mail', { error: error.message, mailId: id });
      return res.status(500).json({ error: 'Failed to delete mail' });
    }
    if (!deleted || deleted.length === 0) {
      return res.status(404).json({ error: 'Mail not found' });
    }

    logger.info('Mail deleted (restorable)', { mailId: id, userId });
    await sendHomeMailRemovedNotice(mail, userId, 'deleted');

    res.json({
      message: 'Mail deleted successfully',
      restorable_until: new Date(Date.parse(deletedAt) + MAIL_RESTORE_DAYS * 24 * 60 * 60 * 1000).toISOString(),
    });

  } catch (err) {
    logger.error('Mail delete error', { error: err.message, mailId: req.params.id });
    res.status(500).json({ error: 'Failed to delete mail' });
  }
});

/**
 * POST /api/mailbox/:id/restore
 * Restore a deleted letter within MAIL_RESTORE_DAYS, or a dismissed one, for
 * any member who could see it.
 */
router.post('/:id/restore', verifyToken, async (req, res) => {
  try {
    const { id } = req.params;
    const mail = await restorableMail(id, req.user.id);
    if (!mail) return res.status(404).json({ error: 'Mail not found' });

    let update;
    let guard;
    if (mail.deleted_at) {
      if (restoreWindowOver(mail)) {
        return res.status(410).json({ error: 'This letter can no longer be restored.' });
      }
      update = { deleted_at: null, deleted_by: null };
      guard = (query) => query.not('deleted_at', 'is', null);
    } else if (mail.lifecycle === 'shredded') {
      update = { lifecycle: mail.opened_at || mail.viewed_at ? 'opened' : 'delivered' };
      guard = (query) => query.eq('lifecycle', 'shredded');
    } else {
      return res.status(409).json({ error: 'This letter is not deleted.' });
    }

    const { data: restored, error } = await guard(
      supabaseAdmin.from('Mail').update(update).eq('id', id)
    ).select('id');
    if (error) {
      logger.error('Error restoring mail', { error: error.message, mailId: id });
      return res.status(500).json({ error: "Couldn't restore this letter. Please try again." });
    }
    if (!restored || restored.length === 0) {
      return res.status(409).json({ error: 'This letter is not deleted.' });
    }

    logger.info('Mail restored', { mailId: id, userId: req.user.id });
    res.json({ message: 'Mail restored' });
  } catch (err) {
    logger.error('Mail restore error', { error: err.message, mailId: req.params.id });
    res.status(500).json({ error: "Couldn't restore this letter. Please try again." });
  }
});

// ============ EARNINGS ROUTES ============

/**
 * GET /api/mailbox/earnings/summary
 * Get user's earnings summary
 */
router.get('/earnings/summary', verifyToken, async (req, res) => {
  try {
    const userId = req.user.id;

    // Get pending earnings
    const { data: pending, error: pendingError } = await supabaseAdmin
      .rpc('get_user_pending_earnings', { p_user_id: userId });

    if (pendingError) {
      logger.error('Error fetching pending earnings', { error: pendingError.message, userId });
    }

    // Get total earned
    const { data: total, error: totalError } = await supabaseAdmin
      .rpc('get_user_total_earned', { p_user_id: userId });

    if (totalError) {
      logger.error('Error fetching total earned', { error: totalError.message, userId });
    }

    res.json({
      pendingEarnings: pending || 0,
      totalEarned: total || 0,
      currency: 'USD'
    });

  } catch (err) {
    logger.error('Earnings summary error', { error: err.message, userId: req.user.id });
    res.status(500).json({ error: 'Failed to fetch earnings summary' });
  }
});

/**
 * GET /api/mailbox/earnings/history
 * Get earnings history
 */
router.get('/earnings/history', verifyToken, async (req, res) => {
  try {
    const userId = req.user.id;
    const { limit = 50, offset = 0 } = req.query;

    const { data: earnings, error } = await supabaseAdmin
      .from('Mail')
      .select('id, type, subject, sender_business_name, payout_amount, payout_status, viewed_at, created_at')
      .eq('recipient_user_id', userId)
      .eq('type', 'ad')
      .eq('viewed', true)
      .not('payout_amount', 'is', null)
      .order('viewed_at', { ascending: false })
      .range(parseInt(offset), parseInt(offset) + parseInt(limit) - 1);

    if (error) {
      logger.error('Error fetching earnings history', { error: error.message, userId });
      return res.status(500).json({ error: 'Failed to fetch earnings history' });
    }

    res.json({
      earnings: earnings || []
    });

  } catch (err) {
    logger.error('Earnings history error', { error: err.message, userId: req.user.id });
    res.status(500).json({ error: 'Failed to fetch earnings history' });
  }
});

// ============ AD CAMPAIGN ROUTES ============

/**
 * POST /api/mailbox/campaigns
 * Create ad campaign (business users)
 */
router.post('/campaigns', verifyToken, validate(createCampaignSchema), async (req, res) => {
  try {
    const userId = req.user.id;
    // A campaign belongs to a business account; a personal account can't create one.
    if (req.user.accountType !== 'business') {
      return res.status(403).json({ error: 'Ad campaigns are for business accounts.', code: 'BUSINESS_ACCOUNT_REQUIRED' });
    }
    const {
      name,
      description,
      targetCities,
      targetStates,
      targetZipcodes,
      targetLocation,
      targetRadiusMeters,
      budgetTotal,
      pricePerView,
      startsAt,
      endsAt
    } = req.body;

    const campaignData = {
      business_user_id: userId,
      name,
      description: description || null,
      target_cities: targetCities || [],
      target_states: targetStates || [],
      target_zipcodes: targetZipcodes || [],
      target_location: targetLocation ? formatLocationForDB(targetLocation.latitude, targetLocation.longitude) : null,
      target_radius_meters: targetRadiusMeters || null,
      budget_total: budgetTotal,
      budget_remaining: budgetTotal,
      price_per_view: pricePerView || 0.10,
      starts_at: startsAt || null,
      ends_at: endsAt || null
    };

    const { data: campaign, error } = await supabaseAdmin
      .from('AdCampaign')
      .insert(campaignData)
      .select()
      .single();

    if (error) {
      logger.error('Error creating campaign', { error: error.message, userId });
      return res.status(500).json({ error: 'Failed to create campaign' });
    }

    logger.info('Campaign created', { campaignId: campaign.id, userId });

    res.status(201).json({
      message: 'Campaign created successfully',
      campaign: forAdvertiser(campaign)
    });

  } catch (err) {
    logger.error('Campaign creation error', { error: err.message, userId: req.user.id });
    res.status(500).json({ error: 'Failed to create campaign' });
  }
});

module.exports = router;
// The card's own checks, for the assistant's card draft (services/ai/composeDrafts.js): the same look the card
// screen asks before a card is sent.
module.exports.checkCard = checkCard;
