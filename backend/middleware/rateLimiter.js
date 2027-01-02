const rateLimit = require('express-rate-limit');
const { timingSafeEqual } = require('node:crypto');
const { clientIpKey } = require('../utils/clientIpKey');

const isRead = (req) => req.method === 'GET' || req.method === 'HEAD' || req.method === 'OPTIONS';

// Visible-message acknowledgements are frequent during a conversation and must
// not spend the same allowance as sending, editing, or unrelated app actions.
function chatTrafficKind(req) {
  const path = String(req.originalUrl || req.url || '').split('?')[0];
  const id = '[0-9a-fA-F-]{36}';
  // A web tab's pass for its live connection, one at every connect: tabs that keep reconnecting on a bad network must
  // not use up the person's ordinary writes.
  if (req.method === 'POST' && path === '/api/auth/live-pass') return 'read';
  // Reading a topic, and catching up on what changed (a read sent as a POST because its cursors outgrow a URL).
  if (req.method === 'POST' && new RegExp(`^/api/chat/(?:rooms|conversations)/${id}/(?:topics/${id}/)?(?:read|changes)$`).test(path)) return 'read';
  if ((req.method === 'POST' && (path === '/api/chat/messages'
    || new RegExp(`^/api/chat/messages/${id}/react$`).test(path)))
    || (['PUT', 'DELETE'].includes(req.method) && new RegExp(`^/api/chat/messages/${id}$`).test(path))) return 'message';
  return null;
}

function hasBriefingCredential(req) {
  if (!/^\/api\/internal\/briefing(?:\/|$)/.test(req.originalUrl || req.url || '')) return false;
  const supplied = req.headers?.['x-internal-api-key'];
  const expected = process.env.INTERNAL_API_KEY;
  if (typeof supplied !== 'string' || !expected) return false;
  const a = Buffer.from(supplied);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}

let accessTokenVerifier = null;
const signedInByRequest = new WeakMap();

/**
 * Whether the request carries sign-in credentials this server can vouch for: the app's bearer token or the web's
 * access cookie, its signature checked here with the keys this process already holds (no network call, no database
 * read; services/accessTokenVerifier signedWithHeldKeys). A token past its expiry still counts, since the app is
 * about to refresh it. When this process holds no key that could decide (just started, before any token was
 * verified), the credential counts as it always has. The web's refresh cookie counts on the refresh route, the only
 * one browsers send it to, which refreshLimiter caps on its own. Decided once per request.
 */
function hasCredential(req) {
  // A scheduler sends many recipients through one IP. Its verified internal
  // key uses the existing authenticated budget, not the anonymous 30/min cap.
  if (hasBriefingCredential(req)) return Promise.resolve(true);
  let decided = signedInByRequest.get(req);
  if (!decided) {
    decided = signedInCredential(req);
    signedInByRequest.set(req, decided);
  }
  return decided;
}

async function signedInCredential(req) {
  const header = String(req.headers?.authorization || '');
  const token = header.startsWith('Bearer ') ? header.slice(7) : (req.cookies?.pantopus_access || null);
  if (token) {
    try {
      accessTokenVerifier ||= require('../services/accessTokenVerifier');
      if ((await accessTokenVerifier.signedWithHeldKeys(token)) !== false) return true;
    } catch {
      return true;
    }
  }
  return Boolean(req.cookies?.pantopus_refresh)
    && String(req.originalUrl || req.url || '').split('?')[0] === '/api/users/refresh';
}

/**
 * App-level write limiters run before authentication, so they only see the client's IP. Many
 * people can share one IP (a household, an office or campus network, a carrier's NAT), so
 * each limiter has two parts, as large APIs do (per-user quotas once authenticated, per-IP
 * caps before that):
 * - here, a per-IP cap (IPv6 by /64): the product's limit for anonymous requests, and ten
 *   times it for requests whose sign-in token this server signed (hasCredential);
 * - `userWriteLimits`, run by verifyToken once the user is verified: the product's limit per
 *   person.
 * Reads (GET/HEAD/OPTIONS) are never counted. Counters are per process (MemoryStore).
 */
function perIpWriteCap({ name, limit, windowMs, message, skip = isRead }) {
  return rateLimit({
    windowMs,
    limit: async (req) => ((await hasCredential(req)) ? limit * 10 : limit),
    standardHeaders: 'draft-7',
    legacyHeaders: false,
    keyGenerator: async (req) => `${name}:${(await hasCredential(req)) ? 'signed-in' : 'anonymous'}:${clientIpKey(req)}`,
    skip,
    message: { error: message },
  });
}

function perUserWriteLimit({ name, limit, windowMs, message }) {
  return rateLimit({
    windowMs,
    limit,
    standardHeaders: 'draft-7',
    legacyHeaders: false,
    keyGenerator: (req) => `${name}:${req.user.id}`,
    skip: (req) => isRead(req) || !req.user?.id,
    message: { error: message },
  });
}

const GLOBAL_WRITES = { name: 'writes', limit: 60, windowMs: 60 * 1000, message: 'Too many requests. Please try again shortly.' };
const CHAT_WRITES = { name: 'chat-writes', limit: 240, windowMs: 60 * 1000, message: 'Too many chat requests. Please try again shortly.' };
const CHAT_READS = { name: 'chat-reads', limit: 240, windowMs: 60 * 1000, message: 'Too many read updates. Please try again shortly.' };
const PAYMENT_WRITES = { name: 'payments', limit: 10, windowMs: 60 * 1000, message: 'Too many payment requests. Please try again shortly.' };
const CONTENT_WRITES = { name: 'content', limit: 20, windowMs: 60 * 1000, message: 'Too many submissions. Please slow down.' };
const HOME_CREATION = { name: 'home-creation', limit: 5, windowMs: 60 * 60 * 1000, message: 'Too many home creation requests. Please try again later.' };

/**
 * Global limiter for all write (POST/PUT/PATCH/DELETE) requests: per IP here (30 a minute
 * anonymous, 300 signed in), and 60 a minute per signed-in person in userWriteLimits.
 * Per-route limiters are stricter and still apply on their own routes.
 */
// A guest's order page reads its order with a POST, so the receipt token travels in the body and never in an address.
// It is a read, asked again every few seconds while the order is open and capped on its own route
// (guestCheckout.guestTokenLimiter): it doesn't spend the writes of everyone else on the same network.
const pathOf = (req) => String(req.originalUrl || req.url || '').split('?')[0];
const isGuestOrderRead = (req) => req.method === 'POST' && pathOf(req) === '/api/orders/guest-receipt';
// Pulse's searches are POSTs for the same reason: the words typed never go in an address. They only read, one request a
// pause in typing, and are capped on their own routes (routes/reinvented.js), so typing never spends a person's writes. So is the place
// typed on the public page /pickup (routes/businessItemSearch.js), which the web's own server asks for all its visitors.
const SEARCHES = new Set(['/api/reinvented/suggest', '/api/reinvented/map/ask', '/api/reinvented/atlas/search', '/api/businesses/items/pickup-place']);
// What a helper would take home for a bid, what a kind of job can include, and what an offer on an item would say are asked the same way while someone types a price or a
// task (docs/product/deal-agent). Nothing is stored, and they have a limit of their own (dealQuestionLimiter), so a helper who tries a few
// prices can still send the bid.
const DEAL_QUESTION = /^\/api\/(?:gigs\/(?:requirements|[0-9a-f-]{36}\/bid-preview)|listings\/(?:[0-9a-f-]{36}\/(?:offer-preview|talks\/preview)|private\/preview|audience\/review))$/i;
// A price check on a street day's invitation is the same: one a tap, capped on its own route (routes/crewDays.js).
const CREW_DAY_QUOTE = /^\/api\/crew-days\/public\/[^/]+\/quote$/;
const isSearch = (req) => req.method === 'POST'
  && (SEARCHES.has(pathOf(req)) || DEAL_QUESTION.test(pathOf(req)) || CREW_DAY_QUOTE.test(pathOf(req)));
const ordinaryIpWriteLimiter = perIpWriteCap({ ...GLOBAL_WRITES, limit: 30, skip: (req) => isRead(req) || isGuestOrderRead(req) || isSearch(req) });
const chatIpWriteLimiter = perIpWriteCap({ ...CHAT_WRITES, limit: 120 });
const globalWriteLimiter = (req, res, next) => (chatTrafficKind(req)
  ? chatIpWriteLimiter(req, res, next) : ordinaryIpWriteLimiter(req, res, next));

/**
 * Stricter limiter for sensitive financial/payment endpoints: 10 writes a minute per person
 * (userWriteLimits) and per anonymous IP.
 */
const financialWriteLimiter = perIpWriteCap(PAYMENT_WRITES);

/** The questions of DEAL_QUESTION: 120 a minute for one person. Goes after sign-in. */
const dealQuestionLimiter = rateLimit({
  windowMs: 60 * 1000,
  limit: 120,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  keyGenerator: (req) => `deal-question:${req.user?.id || clientIpKey(req)}`,
  message: { error: 'That was a lot at once. Try again in a moment.', code: 'RATE_LIMITED' },
});

/**
 * Coupon codes are typed by hand: 30 a minute for one person, over every route that takes one, so nobody can try them one
 * after another. Goes after sign-in and only counts requests that carry a code.
 */
const couponCodeLimiter = rateLimit({
  windowMs: 60 * 1000,
  limit: 30,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  skip: (req) => !req.body?.offer_code,
  keyGenerator: (req) => `coupon-check:${req.user?.id || clientIpKey(req)}`,
  message: { error: 'Too many tries. Please wait a minute and try again.', code: 'RATE_LIMITED' },
});

/**
 * Limiter for content creation (posts, comments, listings, reviews): 20 a minute per person
 * (userWriteLimits) and per anonymous IP.
 */
const contentCreationLimiter = perIpWriteCap({ ...CONTENT_WRITES, skip: (req) => isRead(req) || isSearch(req) });

// Count ONLY the actual home-creation request. This limiter is mounted on
// ALL of /api/homes, and the old blocklist-style skip ('/check-address',
// then '/:homeId/scheduling/**' when Calendarly hit it) meant every NEW
// home-scoped POST silently burned the 5-per-hour home-CREATION budget —
// the Wave 1 claim/fridge-card issue AND revoke endpoints 429'd behind
// their own dedicated limiters, locking a manager out of revoking a
// leaked card. Home creation is exactly `POST /api/homes` (path '/' at
// this mount); everything deeper carries its own limiter.
const isHomeCreation = (req, path = req.path) => req.method === 'POST' && (path === '/' || path === '');

/** Limiter for home creation: 5 homes an hour per person (userWriteLimits) and per anonymous IP. */
const homeCreationLimiter = perIpWriteCap({ ...HOME_CREATION, skip: (req) => !isHomeCreation(req) });

/**
 * The per-person half of the app-level write limiters, keyed by the verified user id.
 * verifyToken runs it (app.js hands it over as `app.locals.userWriteLimits`) once the
 * user is verified; `done` continues the request.
 */
const USER_WRITE_LIMITS = [
  { applies: (_path, req) => !chatTrafficKind(req), limiter: perUserWriteLimit(GLOBAL_WRITES) },
  { applies: (_path, req) => chatTrafficKind(req) === 'message', limiter: perUserWriteLimit(CHAT_WRITES) },
  { applies: (_path, req) => chatTrafficKind(req) === 'read', limiter: perUserWriteLimit(CHAT_READS) },
  { applies: (path) => /^\/api\/(payments|wallet)(\/|$)/.test(path), limiter: perUserWriteLimit(PAYMENT_WRITES) },
  { applies: (path) => /^\/api\/(posts|listings|reviews)(\/|$)/.test(path), limiter: perUserWriteLimit(CONTENT_WRITES) },
  { applies: (path, req) => isHomeCreation(req, path.replace(/^\/api\/homes/, '')), limiter: perUserWriteLimit(HOME_CREATION) },
];

function userWriteLimits(req, res, done) {
  if (isRead(req) || isSearch(req) || !req.user?.id) return done();
  const path = String(req.originalUrl || '').split('?')[0];
  const limits = USER_WRITE_LIMITS.filter((entry) => entry.applies(path, req));
  const run = (i) => (i >= limits.length ? done() : limits[i].limiter(req, res, () => run(i + 1)));
  return run(0);
}

/**
 * Limiter for home-scoped endpoints that send email or spend a vendor
 * call: invites (an email to an address the sender types) and the
 * ATTOM/Claude-backed property suggestions.
 *
 * These used to be covered incidentally by homeCreationLimiter, which
 * was mounted on ALL of /api/homes. Narrowing that limiter to the one
 * request it actually names (POST /api/homes) was correct — it was
 * 429ing ordinary scheduling and safety actions — but it silently took
 * the only limit off these two, leaving a verified user able to fire
 * unbounded invite emails. Named explicitly here so the coverage is
 * visible at the route rather than inherited from a mount.
 *
 * 20 per hour per user: far above real use, far below a mail blast.
 */
const homeOutboundLimiter = rateLimit({
  windowMs: 60 * 60 * 1000,
  limit: 20,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  keyGenerator: (req) => req.user?.id || clientIpKey(req),
  skip: (req) => req.method !== 'POST',
  message: { error: 'Too many requests. Please try again later.' },
});

// File bytes and retries use their own authenticated-user budget, without
// consuming home creation or outbound email allowances.
const homeDocumentUploadLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 20,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  keyGenerator: req => req.user.id,
  message: { error: 'Too many document uploads. Please try again later.' },
});

// A household's own report read for facts (services/householdDocuments): a person sends a few, not hundreds.
const homeDocumentFactsLimiter = rateLimit({
  windowMs: 60 * 60 * 1000,
  limit: 12,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  keyGenerator: req => req.user.id,
  message: { error: 'You have sent a lot of documents. Please try again in an hour.', code: 'HOME_DOCUMENTS_LIMIT' },
});

/**
 * Limiter for ownership claims and verification endpoints.
 * 10 requests per 15 minutes per user.
 */
const ownershipClaimLimiter = rateLimit({
  windowMs: 15 * 60 * 1000, // 15 minutes
  limit: 10,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  keyGenerator: (req) => req.user?.id || clientIpKey(req),
  message: { error: 'Too many ownership claim requests. Please try again later.' },
});

// Starting or refreshing a claim's identity check reads Stripe; a person needs a handful.
const identityCheckLimiter = rateLimit({
  windowMs: 15 * 60 * 1000, // 15 minutes
  limit: 30,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  keyGenerator: (req) => req.user?.id || clientIpKey(req),
  message: { error: 'Too many identity check requests. Please try again later.' },
});

// While Stripe looks at a resident's ID (VERIFY2) the app reads the result every 3 seconds for up to 30.
const homeIdCheckStatusLimiter = rateLimit({
  windowMs: 15 * 60 * 1000, // 15 minutes
  limit: 120,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  keyGenerator: (req) => req.user?.id || clientIpKey(req),
  message: { error: 'Too many identity check requests. Please try again later.' },
});

// Saving/recovering a residency application sends no mail. Give retries their
// own signed-in budget so they cannot consume the separate postcard allowance.
// Status and cancellation remain available when submissions are throttled.
const homeResidencySubmissionLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 30,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  keyGenerator: req => req.user.id,
  message: { code: 'RESIDENCY_SUBMISSION_RATE_LIMITED', error: 'Too many residency submissions. Check the original request’s status or try again later.' },
});

// SQL counts actual postcard admissions. HTTP recovery retries have a separate
// budget so a lost reply cannot consume the three-card allowance.
const homePostcardRequestLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 30,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  keyGenerator: req => req.user.id,
  message: { code: 'POSTCARD_REQUEST_RATE_LIMITED', error: 'Too many postcard requests. Check the saved request’s status or try again later.' },
});

/**
 * Limiter for postcard and verification code endpoints.
 * 3 requests per hour per user — prevents code-request spamming.
 */
const postcardLimiter = rateLimit({
  windowMs: 60 * 60 * 1000, // 1 hour
  limit: 3,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  keyGenerator: (req) => req.user?.id || clientIpKey(req),
  message: { error: 'Too many verification code requests. Please try again later.' },
});

/**
 * Limiter for verification code submission (verify-postcard).
 * 10 attempts per 15 minutes per user — defense-in-depth beyond the per-code lockout.
 */
const verificationAttemptLimiter = rateLimit({
  windowMs: 15 * 60 * 1000, // 15 minutes
  limit: 10,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  keyGenerator: (req) => req.user?.id || clientIpKey(req),
  message: { error: 'Too many verification attempts. Please try again later.' },
});

/**
 * Stricter IP-based limiter for unauthenticated endpoints.
 * 20 requests per minute per IP.
 */
const authEndpointLimiter = rateLimit({
  windowMs: 60 * 1000,
  limit: 20,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  keyGenerator: clientIpKey,
  message: { error: 'Too many requests from this IP. Please try again shortly.' },
});

/**
 * Limiter for address validation calls (Google + Smarty are billed per call).
 * 10 requests per hour per user.
 */
const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;

/**
 * Limiter for the geocoding proxy (/api/geo).
 *
 * CST-01: these endpoints are thin proxies in front of a per-request billed
 * geocoding API. They were mounted unauthenticated and unmetered, so anyone
 * with curl could run up the bill indefinitely (denial-of-wallet).
 *
 * The meter, not authentication, is the control: /geo/autocomplete and
 * /geo/resolve carry the signed-out acquisition funnel (the public /start page
 * and both native launch screens) and cannot require a session.
 *
 * A debounced typeahead spends roughly one call per two keystrokes past the
 * 3-character minimum, so entering one address costs ~5-15 calls. Signed-out
 * callers share an IP bucket of 60 calls a day: about four to six typed
 * addresses, matching the five address lookups a day the preview allows
 * (placeLookupLimiter). After that the apps take a fully typed address.
 * Signed-in callers are individually accountable and get 300 an hour: a flat
 * 60 locked a signed-in user out after four or five addresses, which the Add
 * Home wizard alone can reach. The hourly Mapbox budget for everyone signed
 * out together is in services/geo/signedOutBudget.js.
 */
const signedOutGeocodeLimiter = rateLimit({
  windowMs: DAY_MS,
  limit: 60,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  keyGenerator: clientIpKey,
  skip: (req) => Boolean(req.user?.id),
  message: {
    error: 'GEO_LOOKUP_LIMIT',
    message: "You've used today's free address suggestions. Sign in to keep going, or try again tomorrow.",
  },
});

const signedInGeocodeLimiter = rateLimit({
  windowMs: HOUR_MS,
  limit: 300,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  keyGenerator: (req) => req.user.id,
  skip: (req) => !req.user?.id,
  message: { error: 'Too many location lookups. Please try again later.' },
});

const geocodeLimiter = [signedOutGeocodeLimiter, signedInGeocodeLimiter];

const addressValidationLimiter = rateLimit({
  windowMs: 60 * 60 * 1000, // 1 hour
  limit: 10,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  keyGenerator: (req) => req.user?.id || clientIpKey(req),
  message: { error: 'Too many address validation requests. Please try again later.' },
});

/**
 * Limiter for address claim creation.
 * 3 claims per day per user — prevents claim spamming.
 */
const addressClaimLimiter = rateLimit({
  windowMs: 24 * 60 * 60 * 1000, // 24 hours
  limit: 3,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  keyGenerator: (req) => req.user?.id || clientIpKey(req),
  message: { error: 'Too many address claims. Please try again tomorrow.' },
});

/**
 * Limiter for landlord lease invite / approval endpoints.
 * 20 requests per 15 minutes per user.
 */
const landlordLeaseLimiter = rateLimit({
  windowMs: 15 * 60 * 1000, // 15 minutes
  limit: 20,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  keyGenerator: (req) => req.user?.id || clientIpKey(req),
  message: { error: 'Too many lease management requests. Please try again later.' },
});

/**
 * Limiter for AI chat agent (streaming).
 * 40 requests per hour per user: the Ask buttons on each tab make a few quick
 * turns in a row normal. The daily budget per person and the global cap
 * (services/ai/assistantBudget.js) bound the spend across servers.
 */
const aiChatLimiter = rateLimit({
  windowMs: 60 * 60 * 1000, // 1 hour
  limit: 40,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  keyGenerator: (req) => req.user?.id || clientIpKey(req),
  message: { error: 'AI_RATE_LIMITED', message: 'Too many AI requests. Please try again later.' },
});

/**
 * Limiter for AI single-turn drafts (listing, post, mail summary, place brief).
 * 30 requests per hour per user.
 */
const aiDraftLimiter = rateLimit({
  windowMs: 60 * 60 * 1000, // 1 hour
  limit: 30,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  keyGenerator: (req) => req.user?.id || clientIpKey(req),
  message: { error: 'AI_RATE_LIMITED', message: 'Too many AI requests. Please try again later.' },
  // A route that has a plain answer of its own (req.aiDraftFallback, the task draft's parser) carries on past the
  // limit with req.aiDraftRefused set; every other route answers 429 as before.
  handler: (req, res, next, options) => {
    if (req.aiDraftFallback) { req.aiDraftRefused = true; return next(); }
    return res.status(options.statusCode).send(options.message);
  },
});

/**
 * Limiter for public preview endpoints (gig, listing, post previews).
 * 60 requests per minute per IP — generous for crawlers / social previews,
 * but low enough to deter scraping.
 */
const previewLimiter = rateLimit({
  windowMs: 60 * 1000,
  limit: 60,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  keyGenerator: clientIpKey,
  message: { error: 'Too many preview requests. Please try again shortly.' },
});

/**
 * Address lookups on the Place launch screen (GET /api/public/place): five a
 * day per account when signed in, else per network (IP, IPv6 by /64). People
 * look up their own home, and the suggestions make mistakes rare; the window
 * is a day rather than a lifetime because networks are shared (households,
 * carrier NAT: the API has no IPv6 address) and a lifetime count would need a
 * stored record of every network, which the preview promises not to keep.
 *
 * Only lookups that cost money count. The route marks a person's own repeat of
 * an address within ten minutes free (`req.placeLookup.free`; the geocode is
 * still cached) and refunds lookups the geocoder never answered or the hourly
 * budget refused. A refund comes from the route, not `skipFailedRequests`,
 * which also refunds when the client hangs up: a script could abort every
 * request after the geocode started and never be counted.
 *
 * Share-card renders are the card's viewers (link-preview crawlers), not the
 * visitor's lookups, so they have their own hourly budget (shareCardRenderLimiter).
 */
const placeLookupStore = new rateLimit.MemoryStore();

/** Whose allowance a lookup spends: the account when signed in, else the network. */
const placeLookupKey = (req) => (req.user?.id ? `user:${req.user.id}` : `ip:${clientIpKey(req)}`);

const placeLookupLimiter = rateLimit({
  windowMs: DAY_MS,
  limit: 5,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  store: placeLookupStore,
  keyGenerator: placeLookupKey,
  skip: (req) => Boolean(req.placeLookup?.free),
  message: (req) => ({
    error: 'PLACE_LOOKUP_LIMIT',
    message: req.user?.id
      ? "You've looked up a lot of addresses today. Please try again tomorrow."
      : "You've used today's free address lookups. Create a free account to keep going, or try again tomorrow.",
  }),
});

/** Give back a counted lookup that cost nothing. */
placeLookupLimiter.refund = (req) => placeLookupStore.decrement(placeLookupKey(req));

/** Forget every allowance (tests start each case from a fresh day). */
placeLookupLimiter.resetAll = () => placeLookupStore.resetAll();

/**
 * Share-card images (web /api/og/place) render the address preview for
 * whoever fetches the image, usually a link-preview crawler on a shared
 * address, so they don't spend a visitor's daily lookups. They share one
 * hourly budget instead (GEO_OG_HOURLY_RENDERS, default 100); their Mapbox
 * calls also count in the signed-out hourly budget. Over it, the card renders
 * without the preview.
 */
const shareCardRenderLimiter = rateLimit({
  windowMs: HOUR_MS,
  limit: () => {
    const n = Number.parseInt(process.env.GEO_OG_HOURLY_RENDERS, 10);
    return Number.isInteger(n) && n > 0 ? n : 100;
  },
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  keyGenerator: () => 'share-card',
  skip: (req) => !req.placeLookup?.shareCard,
  message: { error: 'SHARE_CARD_BUSY', message: 'Share cards are busy right now. Please try again in a few minutes.' },
});

/**
 * Limiter for Support Train organizer/helper write actions: 120 per 5 minutes for a signed-in person, 30 for a caller
 * with no account (keyed by IP; the guest sign-up route reaches this before sign-in is read).
 *
 * Founder 2026-11-18: raised from 30 for everyone. An organizer setting up a two-week Train date by date (~14 adds),
 * filling in its details, publishing and then sharing the address with a dozen helpers makes ~30 writes in a few
 * minutes, and fixing a few dates or removing signups adds more; 120 is four times that with room for a busy evening,
 * and still stops a runaway client. Guest sign-ups keep their own 8-a-day limit.
 */
const SUPPORT_TRAIN_WRITES_SIGNED_IN = 120;
const SUPPORT_TRAIN_WRITES_NO_ACCOUNT = 30;
const supportTrainWriteLimiter = rateLimit({
  windowMs: 5 * 60 * 1000, // 5 minutes
  limit: (req) => (req.user?.id ? SUPPORT_TRAIN_WRITES_SIGNED_IN : SUPPORT_TRAIN_WRITES_NO_ACCOUNT),
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  keyGenerator: (req) => req.user?.id || clientIpKey(req),
  skip: (req) => req.method === 'GET' || req.method === 'HEAD' || req.method === 'OPTIONS',
  message: { error: 'Too many support train requests. Please try again shortly.' },
});

/**
 * Signups one caller makes on one Support Train through the page anyone with the link can open
 * (POST /api/activities/support-trains/:id/slots/:slotId/guest-reserve): eight a day.
 */
const supportTrainGuestSignupLimiter = rateLimit({
  windowMs: 24 * 60 * 60 * 1000,
  limit: 8,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  keyGenerator: (req) => `train-guest:${req.params.id}:${req.user?.id || clientIpKey(req)}`,
  message: { error: 'TOO_MANY_SIGNUPS', message: 'That is a lot of signups for one day. Please try again tomorrow.' },
});

/**
 * Limiter for Support Train AI draft-from-story endpoint.
 * 10 requests per 5 minutes per user — drafting is expensive.
 */
const supportTrainDraftLimiter = rateLimit({
  windowMs: 5 * 60 * 1000, // 5 minutes
  limit: 10,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  keyGenerator: (req) => req.user?.id || clientIpKey(req),
  message: { error: 'AI_RATE_LIMITED', message: 'Too many draft requests. Please try again shortly.' },
});

/**
 * In-app feedback (routes/supportFeedback.js): each send is an email to the team.
 * 5 per hour per signed-in person: far above real use, far below a mail blast.
 */
const supportFeedbackLimiter = rateLimit({
  windowMs: 60 * 60 * 1000,
  limit: 5,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  keyGenerator: (req) => req.user?.id || clientIpKey(req),
  message: { error: 'You have sent a lot of feedback. Please try again in an hour.', code: 'FEEDBACK_LIMIT' },
});

/**
 * Messages to support about finished work (routes/gigs.js): 5 per hour per person, apart from other feedback. The first about
 * each task always goes out, and by the time this counts, the clock of the task has been stopped.
 */
const taskProblemLimiter = rateLimit({
  windowMs: 60 * 60 * 1000,
  limit: 5,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  keyGenerator: (req) => req.user?.id || clientIpKey(req),
  skip: (req) => req.taskProblem?.first === true,
  message: (req) => ({ error: require('../services/gigConfirm').tooManyWords(req.taskProblem?.gig), code: 'PROBLEM_LIMIT' }),
});

/**
 * Limiter for Beacon follow/unfollow writes.
 * 15 requests per 5 minutes per user — allows normal correction while
 * slowing audience graph probing and follow-spam.
 */
const personaFollowLimiter = rateLimit({
  windowMs: 5 * 60 * 1000,
  limit: 15,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  keyGenerator: (req) => req.user?.id || clientIpKey(req),
  message: { error: 'Too many Beacon follow requests. Please try again shortly.' },
});

/**
 * Limiter for persona broadcast publishing.
 * 20 messages per 15 minutes per user — generous for real posting, tight
 * enough to prevent accidental loops or broadcast spam.
 */
const broadcastPublishLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 20,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  keyGenerator: (req) => req.user?.id || clientIpKey(req),
  message: { error: 'Too many broadcast messages. Please try again shortly.' },
});

/**
 * Limiter for residency-letter issuance.
 * 10 letters per day per user — letters are durable artifacts; normal use
 * is a handful per year, so this only stops runaway/scripted issuance.
 */
const residencyLetterIssueLimiter = rateLimit({
  windowMs: 24 * 60 * 60 * 1000, // 24 hours
  limit: 10,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  keyGenerator: (req) => req.user?.id || clientIpKey(req),
  message: { error: 'Too many letters issued today. Please try again tomorrow.' },
});

/**
 * Limiter for residency-claim issuance.
 * Claims are cheap rows (no PDF) and short-lived by design, so the normal
 * pattern is a few per errand; 30/day stops scripted issuance without
 * getting in the way of a busy move week.
 */
const residencyClaimIssueLimiter = rateLimit({
  windowMs: 24 * 60 * 60 * 1000, // 24 hours
  limit: 30,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  keyGenerator: (req) => req.user?.id || clientIpKey(req),
  message: { error: 'Too many claims issued today. Please try again tomorrow.' },
});

/**
 * Limiter for fridge-card issuance — its own bucket, so a busy claim
 * week can never eat the card budget (or show a claims-worded 429 on
 * the card endpoint). Cards are durable household artifacts; 10/day
 * only stops runaway issuance.
 */
const fridgeCardIssueLimiter = rateLimit({
  windowMs: 24 * 60 * 60 * 1000, // 24 hours
  limit: 10,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  keyGenerator: (req) => req.user?.id || clientIpKey(req),
  message: { error: 'Too many cards issued today. Please try again tomorrow.' },
});

/**
 * Limiter for public (unauthenticated) Calendarly booking writes — create / reschedule / cancel
 * via /api/public/book and /api/public/booking. Tighter than the read previewLimiter and keyed
 * per-user-or-IP, since these create rows, fire payment intents, and send email. Skips reads.
 */
const bookingWriteLimiter = rateLimit({
  windowMs: 10 * 60 * 1000, // 10 minutes
  limit: 20,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  keyGenerator: (req) => req.user?.id || clientIpKey(req),
  skip: (req) => req.method === 'GET' || req.method === 'HEAD' || req.method === 'OPTIONS',
  message: { error: 'Too many booking requests. Please try again shortly.' },
});

/**
 * A host's notes about one booking (POST /api/scheduling/bookings/:id/nudge): three a day for a booking, whoever on
 * the host's side sends them.
 */
const bookingNudgeLimiter = rateLimit({
  windowMs: 24 * 60 * 60 * 1000,
  limit: 3,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  keyGenerator: (req) => `booking-nudge:${req.params.id}`,
  skipFailedRequests: true, // one that wasn't sent isn't one of the day's notes
  message: { error: 'This booking has had its notes for today. Try again tomorrow.' },
});

module.exports = {
  bookingNudgeLimiter,
  clientIpKey,
  userWriteLimits,
  geocodeLimiter,
  globalWriteLimiter,
  financialWriteLimiter,
  bookingWriteLimiter,
  contentCreationLimiter,
  homeCreationLimiter,
  homeOutboundLimiter,
  homeDocumentUploadLimiter,
  homeDocumentFactsLimiter,
  ownershipClaimLimiter,
  identityCheckLimiter,
  homeIdCheckStatusLimiter,
  homeResidencySubmissionLimiter,
  homePostcardRequestLimiter,
  postcardLimiter,
  verificationAttemptLimiter,
  authEndpointLimiter,
  addressValidationLimiter,
  addressClaimLimiter,
  landlordLeaseLimiter,
  aiChatLimiter,
  aiDraftLimiter,
  previewLimiter,
  placeLookupKey,
  placeLookupLimiter,
  shareCardRenderLimiter,
  supportTrainWriteLimiter,
  supportTrainGuestSignupLimiter,
  supportTrainDraftLimiter,
  personaFollowLimiter,
  supportFeedbackLimiter,
  taskProblemLimiter,
  broadcastPublishLimiter,
  residencyLetterIssueLimiter,
  residencyClaimIssueLimiter,
  fridgeCardIssueLimiter,
  couponCodeLimiter,
  dealQuestionLimiter,
};
