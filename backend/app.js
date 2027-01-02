const fs = require('fs');
const dotenvPath = fs.existsSync('.env') ? '.env' : '.env.dev';
require('dotenv').config({ path: dotenvPath });
require('./config/stagingRuntime').validateStagingRuntime();
// Traces (where OTEL_EXPORTER_OTLP_ENDPOINT is set) start before http and Express load, so both are instrumented.
const tracing = require('./utils/tracing');
tracing.start('pantopus-api');

const express = require('express');
const http = require('http');
const socketIo = require('socket.io');
const cors = require('cors');
const helmet = require('helmet');
const cookieParser = require('cookie-parser');
const compression = require('compression');
const crypto = require('crypto');

// Import routes
const userRoutes = require('./routes/users');
const gigRoutes = require('./routes/gigs');
const mailboxRoutes = require('./routes/mailbox');
const homeRoutes = require('./routes/home');
const postRoutes = require('./routes/posts');
const fileRoutes = require('./routes/files');
const chatRoutes = require('./routes/chats');
const payRoutes = require('./routes/pays');
const stripeWebhooksRouter = require('./stripe/stripeWebhooks');
const stripeIdentityWebhooksRouter = require('./stripe/stripeIdentityWebhooks');
const lobWebhookRouter = require('./routes/lobWebhook');
const debugRoutes = require('./debug');
const geoRoutes = require('./routes/geo');
const offersRoutes = require('./routes/offers');
const notificationRoutes = require('./routes/notifications');
const uploadRoutes = require('./routes/upload');       // NEW: S3 uploads
const reviewRoutes = require('./routes/reviews');       // NEW: Reviews
const businessRoutes = require('./routes/businesses');   // Business profiles
const businessIamRoutes = require('./routes/businessIam'); // Business IAM
const businessSeatRoutes = require('./routes/businessSeats'); // Business Seats (Identity Firewall)
const privacyRoutes = require('./routes/privacy'); // Privacy settings & blocks (Identity Firewall)
const supportFeedbackRoutes = require('./routes/supportFeedback'); // In-app feedback (Settings → Help)
const magicTaskRoutes = require('./routes/magicTask'); // Magic Task (AI-powered task posting)
const aiRoutes = require('./routes/ai');               // AI Agent (chat, drafts, place brief)
const supportTrainRoutes = require('./routes/supportTrains'); // Support Train (activities)
const businessVerificationRoutes = require('./routes/businessVerification'); // Business verification
const businessFoundingRoutes = require('./routes/businessFounding'); // Founding business offer
const walletRoutes = require('./routes/wallet');           // Wallet/balance
const relationshipRoutes = require('./routes/relationships'); // Trust graph (connections)
const professionalRoutes = require('./routes/professional'); // Professional mode
const localProfileRoutes = require('./routes/localProfiles'); // Local Profile identity surface
const personaRoutes = require('./routes/personas'); // Audience Profile / PublicPersona
const broadcastChannelRoutes = require('./routes/broadcastChannels'); // Persona broadcast
const identityCenterRoutes = require('./routes/identityCenter'); // Identity Center + View As
const identitySearchRoutes = require('./routes/identitySearch'); // Identity Firewall profile discovery
const { isIdentityFirewallEnabled, isPersonaEnabled, isPersonaBroadcastEnabled } = require('./utils/featureFlags');
const hubRoutes = require('./routes/hub');                     // Hub (Mission Control)
const locationRoutes = require('./routes/location');           // Viewing Location
const listingRoutes = require('./routes/listings');             // Marketplace Listings
const listingItemRoutes = require('./routes/listingItems');     // Item facts, handoff and offer terms (switch deal_items)
const listingOfferRoutes = require('./routes/listingOffers');   // Listing Offers
const listingTradeRoutes = require('./routes/listingTrades');   // Listing Trades
const businessDiscoveryRoutes = require('./routes/businessDiscovery'); // Neighbor trust + discovery
const businessPublicPageRoutes = require('./routes/businessPublicPage'); // Public business page
const blockRoutes = require('./routes/blocks'); // User block/unblock
const transactionReviewRoutes = require('./routes/transactionReviews'); // Transaction reviews (marketplace)
const marketplaceRoutes = require('./routes/marketplace');               // Marketplace (price intel, reputation)
const linkPreviewRoutes = require('./routes/linkPreview');               // Link preview (OG metadata extraction)

// Import rate limiting middleware
const {
  globalWriteLimiter, financialWriteLimiter, contentCreationLimiter,
  homeCreationLimiter, ownershipClaimLimiter, postcardLimiter,
  verificationAttemptLimiter, authEndpointLimiter, previewLimiter, userWriteLimits,
} = require('./middleware/rateLimiter');

// Import APM middleware
const { apmMiddleware, getMetrics } = require('./middleware/apm');
const dbTiming = require('./utils/dbTiming');
const { getSnapshot: getAddressVerificationMetrics } = require('./services/addressValidation/addressVerificationMetrics');
const { getSnapshot: getPeopleSearchMetrics } = require('./services/personSearch');

// Import socket server
const chatSocketio = require('./socket/chatSocketio');

// Import background jobs
const { startJobs, stopJobs } = require('./jobs');
const { initPgBoss, stopPgBoss } = require('./jobs/pgBossManager');
const { registerPgBossJobs } = require('./jobs/pgBossJobs');

// Import logger
const logger = require('./utils/logger');
const { isUserFacing } = require('./utils/userFacingError');

// Verify Supabase connection
const supabaseAdmin = require('./config/supabaseAdmin');

// Initialize Express app
const app = express();
const server = http.createServer(app);

function parseTrustProxy(value) {
  if (value === undefined || value === null || value === '') return false;
  if (typeof value === 'number') return value;
  const normalized = String(value).trim().toLowerCase();
  if (['true', 'yes', 'on'].includes(normalized)) return 1;
  if (['false', 'no', 'off'].includes(normalized)) return false;
  const parsed = Number.parseInt(normalized, 10);
  if (Number.isFinite(parsed)) return parsed;
  return value;
}

function envFlagEnabled(name, defaultValue = true) {
  const value = process.env[name];
  if (value === undefined || value === null || value === '') return defaultValue;
  return !['false', '0', 'no', 'off'].includes(String(value).trim().toLowerCase());
}

const DEFAULT_DEV_ORIGINS = [
  'http://localhost:3000',
  'http://127.0.0.1:3000',
  'http://localhost:3001',
  'http://127.0.0.1:3001',
  'http://localhost:4010',
  'http://127.0.0.1:4010',
];

function normalizeOrigin(value) {
  return String(value || '').trim().replace(/\/+$/, '');
}

function parseAllowedOrigins() {
  const fromAppUrl = normalizeOrigin(process.env.APP_URL);
  const fromList = String(process.env.APP_URLS || '')
    .split(',')
    .map(normalizeOrigin)
    .filter(Boolean);
  const isProduction = process.env.NODE_ENV === 'production';
  // A local web app's other dev ports on APP_URL's host; hosted servers (NODE_ENV=production, staging included)
  // serve the web on its own origin only.
  const fromAppUrlSiblingPorts = [];
  if (fromAppUrl && !isProduction) {
    try {
      const parsed = new URL(fromAppUrl);
      const baseHost = `${parsed.protocol}//${parsed.hostname}`;
      fromAppUrlSiblingPorts.push(`${baseHost}:3000`, `${baseHost}:3001`, `${baseHost}:4010`);
    } catch {
      // ignore invalid APP_URL format
    }
  }
  const merged = [
    ...(isProduction ? [] : DEFAULT_DEV_ORIGINS), // localhost only in non-production
    ...(fromAppUrl ? [fromAppUrl] : []),
    ...fromAppUrlSiblingPorts,
    ...fromList,
  ];
  return Array.from(new Set(merged));
}

const allowedOrigins = parseAllowedOrigins();
const isAllowedOrigin = (origin) => {
  if (!origin) return true; // same-origin/non-browser clients
  const normalized = normalizeOrigin(origin);
  return allowedOrigins.includes(normalized);
};

const configuredTrustProxy = String(process.env.TRUST_PROXY || '').trim();
const trustProxy = parseTrustProxy(
  configuredTrustProxy || (process.env.NODE_ENV === 'production' ? '1' : 'false')
);

if (configuredTrustProxy && ['true', 'yes', 'on'].includes(configuredTrustProxy.toLowerCase())) {
  logger.warn(
    'TRUST_PROXY=true is too permissive for IP-based rate limiting; treating it as 1 trusted proxy hop. Set TRUST_PROXY to an exact hop count or subnet list if your deployment uses a different proxy chain.'
  );
}

app.set('trust proxy', trustProxy);
// Web requests arrive through Vercel; recover the visitor's address before logging and limits.
app.use(require('./middleware/edgeClientIp'));

// The iPhone app's WebSocket library names the address it connects to as its Origin (wss://api.pantopus.com), and was
// refused for it: every iPhone stayed on repeated requests. A browser always names the page's own http or https address,
// so no web page can send such an Origin. It says what a missing one says, that this isn't a web page.
const isAppSocketOrigin = (origin) => /^wss?:\/\//i.test(origin || '');

// Initialize Socket.io
const io = socketIo(server, {
  // Accept /socket.io as well as /socket.io/ (engine.io matches this path as
  // a prefix). The web connects same-origin through the Next rewrite, and Next
  // redirects /socket.io/ to /socket.io, which used to 404 here, so the web's
  // realtime never connected off localhost. The apps keep the default path.
  addTrailingSlash: false,
  // A connection that dies silently (a phone changing networks, a NAT dropping it) is noticed by
  // both ends after pingInterval + pingTimeout. The defaults (25 s + 20 s) left a client up to about
  // 45 s without live messages; a ping is a few bytes and runs only while a socket is open.
  pingInterval: 10_000,
  pingTimeout: 10_000,
  cors: {
    origin: (origin, callback) => {
      if (isAllowedOrigin(origin) || isAppSocketOrigin(origin)) return callback(null, true);
      return callback(new Error('Not allowed by CORS'));
    },
    methods: ['GET', 'POST'],
    credentials: true
  }
});
require('./utils/metrics').watchSocketServer(io);

// The public MCP server (Track C): POST /mcp and GET /.well-known/mcp.json. Mounted here, before the app's own CORS
// check, because any origin may call it; it carries its own headers, limits and body cap (backend/mcp/index.js).
require('./mcp').mount(app);

// ============ MIDDLEWARE ============

// CORS configuration
const corsOptions = {
  origin: (origin, callback) => {
    if (isAllowedOrigin(origin)) return callback(null, true);
    logger.warn('CORS blocked request origin', { origin, allowedOrigins });
    return callback(new Error('Not allowed by CORS'));
  },
  credentials: true,
  optionsSuccessStatus: 200
};
app.use(cors(corsOptions));

// Security headers (X-Content-Type-Options, X-Frame-Options, HSTS, etc.)
app.use(helmet());

// The answer to a write is never reusable, and sign-in, refresh, reset-password, OAuth and resume answers carry
// tokens: without this, iOS's disk cache keeps them. A read sent with an account's credentials (the apps' Bearer,
// the web's access cookie) answers with that account's data, such as door codes, fridge cards, the wallet or the
// profile; without a Cache-Control, HTTP caches on the phone and in the browser keep a copy on disk.
// A route that sets its own Cache-Control keeps it, and Express's ETag is unchanged.
// cookieParser runs later, so the access cookie is read from the raw header.
const ACCESS_COOKIE = /(?:^|;\s*)pantopus_access=/;
app.use('/api', (req, res, next) => {
  if (req.method === 'GET' || req.method === 'HEAD') {
    if (req.headers.authorization || ACCESS_COOKIE.test(req.headers.cookie || '')) res.setHeader('Cache-Control', 'private, no-store');
  } else if (req.method !== 'OPTIONS') {
    res.setHeader('Cache-Control', 'no-store');
  }
  next();
});

// Who a booking is for (a child, a pet) never leaves in an answer, not even sealed: its own route alone opens it.
app.use('/api', require('./services/scheduling/bookingForWhom').hideForWhom);

// Attach X-Request-Id before webhooks, request logging, and APM so every log line correlates.
const requestIdMiddleware = require('./middleware/requestId');
app.use(requestIdMiddleware);

// Stripe webhooks must use raw body for signature verification.
// Mount BEFORE JSON/urlencoded parsers and before 404/error handlers.
app.use(
  '/api/webhooks/stripe',
  express.raw({ type: 'application/json' }),
  stripeWebhooksRouter
);
app.use(
  '/api/webhooks/stripe-identity',
  express.raw({ type: 'application/json' }),
  stripeIdentityWebhooksRouter
);

// Lob webhooks also need raw body for HMAC signature verification.
app.use(
  '/api/v1/webhooks/lob',
  express.raw({ type: 'application/json' }),
  lobWebhookRouter
);
app.use(
  '/api/v1/webhooks/postgrid',
  express.raw({ type: 'application/json' }),
  lobWebhookRouter.postgridWebhookRouter
);

// Square and Shopify tell us about catalog and stock changes (Wave D): signed over the exact bytes, so raw too.
app.use(
  '/api/webhooks/pos',
  express.raw({ type: 'application/json', limit: '2mb' }),
  require('./routes/posWebhooks')
);

// Internal email-inbound webhook (P2.9 / §17 #8). The Lambda signs the
// raw body, so this route MUST receive the raw bytes — mount before
// the JSON body parser, same pattern as the Stripe + Lob webhooks.
app.use(
  '/api/internal/email-inbound',
  express.raw({ type: '*/*', limit: '5mb' }),
  require('./routes/internalEmailInbound'),
);

// Cookie parsing (AUTH-3.3) — after webhook routes. JSON and urlencoded bodies are read
// only after the rate limiters below (REQUEST BODIES).
app.use(cookieParser());

// Compress JSON answers over 1 KB for clients that accept it (the apps' HTTP stacks and browsers do, and decompress
// transparently). Only JSON: event streams must flush as they go, and files keep their own encoding.
const JSON_TYPE = /^application\/(?:[\w.+-]+\+)?json\b/i;
app.use(compression({
  filter: (req, res) => JSON_TYPE.test(String(res.getHeader('Content-Type') || '')) && compression.filter(req, res),
}));

// NOTE: CSRF protection is applied per-route AFTER verifyToken (which
// sets req._authMethod). See verifyToken.js for the combined middleware.

// Request logging middleware.
//
// Public bearer-code URLs are redacted before logging: a fridge card,
// (case-INSENSITIVE, because Express routing is — /API/Public/... reaches
// the same handler and must not log the code either.)
// residency claim/letter, invite opt-out code or a card's short link
// (/c/<code> on the web) IS the credential, and writing it next to an IP +
// user agent would turn the log stream into a directory of live codes.
const BEARER_CODE_PATH = /^(\/api\/public\/(?:fridge-cards|residency-claims|residency-letters|block-invites\/opt-out)|\/api\/mailbox\/claim\/code)\/[^/]+/i;

// Paths where the REQUEST ITSELF is the sensitive fact, so no caller
// identifiers are recorded alongside it.
//
// Unlisted is "get my address off the internet". Its readers are
// disproportionately hiding from a specific person, the feature promises
// in writing that we do not record that they looked, and the route
// deliberately persists nothing and sends nothing to a third party — all
// of which an IP + user-agent + timestamp row quietly undoes. The typed
// address was never logged (it is a query param; `req.path` excludes the
// query string), but "this IP opened the page for people hiding their
// address" is itself the disclosure worth avoiding.
//
// The path is still logged, so volume, latency and errors stay visible,
// and abuse control is unaffected — the mount-level previewLimiter rate
// limits per IP without reading this log.
//
// Finding things (routes/ideas.js) promises that the place somebody gives is used for one answer
// and forgotten, so who asked, and from which network, isn't written down either.
// Home while you're away (routes/away.js): a tap there says that somebody's home is empty.
const NO_CALLER_ID_PATH = /^\/api\/(?:public\/unlisted|ideas|ai\/away(?:\/[a-z]+)?)\/?$/i;
// A link for one purpose (routes/profilePage.js): its key is its only credential, so the log keeps ":key".
const PROFILE_LINK_KEY_PATH = /^(\/api\/profile-page\/[^/]+\/v)\/[^/]+/i;
// Which build is asking, as its X-Client-Platform header says: ios-2.0.7, android-2.0.9, web-1a2b3c4d. A bare
// "android" is a build from before November 2026. It counts how many old builds remain
// (scripts/client-build-report.js) and is logged only in this shape.
const CLIENT_BUILD = /^(ios|android|web)(-[\w.+-]{1,40})?$/;
const clientBuild = (req) => {
  const build = req.get('x-client-platform');
  return CLIENT_BUILD.test(build || '') ? build : undefined;
};
app.use((req, res, next) => {
  const path = req.path.replace(BEARER_CODE_PATH, '$1/:code').replace(PROFILE_LINK_KEY_PATH, '$1/:key');
  logger.info(`${req.method} ${path}`, NO_CALLER_ID_PATH.test(req.path)
    ? {}
    : { requestId: req.requestId, ip: req.ip, userAgent: req.get('user-agent'), client: clientBuild(req) });
  next();
});

// APM: response time tracking (before routes)
app.use(apmMiddleware);

// ============ HEALTH CHECK ============

app.get('/', (req, res) => {
  res.json({
    status: 'ok',
    message: 'Pantopus Backend Running',
    version: '1.0.0',
    timestamp: new Date().toISOString()
  });
});

const propertyRecordsConfig = require('./config/propertyRecords');
const propertyRecordsRouter = require('./services/propertyRecords/router');
// Docker's readiness check (scripts/healthcheck.js) asks from inside the container every 5 seconds.
// Its healthy answer is reused for 15 seconds, and checks that arrive together share one query, so it
// costs the database 4 queries a minute instead of 12. A check from outside the container (the proxy,
// a deploy, the health monitor) always asks the database, and a failure is never reused.
const HEALTHY_REUSE_MS = 15 * 1000;
const CONTAINER_ADDRESSES = new Set(['127.0.0.1', '::1', '::ffff:127.0.0.1']);
let lastHealthyAt = 0;
let healthProbe = null;

function probeDatabase() {
  if (!healthProbe) {
    healthProbe = (async () => {
      // Connectivity only: a HEAD request through the service client makes PostgREST run a query
      // but returns no rows, so the check depends neither on table contents nor on what client roles
      // may read (their grants keep narrowing). The Supabase JS client has no raw SQL; this is its
      // "select 1".
      const { error } = await supabaseAdmin
        .from('User')
        .select('id', { head: true })
        .limit(1);
      if (error) throw error;
      lastHealthyAt = Date.now();
    })().finally(() => { healthProbe = null; });
  }
  return healthProbe;
}

app.get('/health', async (req, res) => {
  try {
    const fromContainer = CONTAINER_ADDRESSES.has(req.socket.remoteAddress);
    if (!fromContainer || Date.now() - lastHealthyAt >= HEALTHY_REUSE_MS) await probeDatabase();

    res.json({
      status: 'healthy',
      database: 'connected',
      // Pantopus's own property index, where it's on: a reading for the monitor, never a reason to call the API unhealthy.
      ...(propertyRecordsConfig.enabled() ? { property_index: propertyRecordsRouter.health() } : {}),
      timestamp: new Date().toISOString()
    });
  } catch (err) {
    logger.error('Health check failed', { error: err.message });
    res.status(503).json({
      status: 'unhealthy',
      database: 'disconnected',
      // The detail stays in the log; a public endpoint shouldn't echo internal errors.
      error: 'Database check failed',
      timestamp: new Date().toISOString()
    });
  }
});

// ============ APM METRICS ENDPOINT ============

// Timings per route, memory and the day's vendor call counts describe the service's insides, so on a hosted
// server (staging and production both run as production) only a caller with the internal key reads them;
// anyone else gets the same 404 as an unknown path. The hosts' nginx refuses this path from the internet as
// well; this keeps it closed if that rule is ever lost.
function hasInternalKey(req) {
  const expected = process.env.INTERNAL_API_KEY;
  const supplied = req.headers['x-internal-key'];
  if (!expected || typeof supplied !== 'string') return false;
  const a = Buffer.from(supplied);
  const b = Buffer.from(expected);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

app.get('/api/health/metrics', (req, res) => {
  if (process.env.NODE_ENV === 'production' && !hasInternalKey(req)) {
    return res.status(404).json({ error: 'Route not found', path: req.path, method: req.method });
  }
  res.json({
    uptime_seconds: Math.round(process.uptime()),
    memory_mb: Math.round(process.memoryUsage().rss / 1024 / 1024),
    routes: getMetrics(),
    address_verification: getAddressVerificationMetrics(),
    people_search: getPeopleSearchMetrics(),
    vendor_calls_today: require('./services/propertyRecords/counts').vendorsToday(),
  });
});

// ============ GLOBAL RATE LIMITING (write endpoints) ============
// These run before authentication, so they cap per client IP; verifyToken applies the per-person
// half once the user is verified (see middleware/rateLimiter.js).
app.locals.userWriteLimits = userWriteLimits;
app.use('/api', globalWriteLimiter);

// Stricter limiters for financial and content endpoints
app.use('/api/payments', financialWriteLimiter);
app.use('/api/wallet', financialWriteLimiter);
app.use('/api/posts', contentCreationLimiter);
app.use('/api/listings', contentCreationLimiter);
app.use('/api/reviews', contentCreationLimiter);

// Home ownership and verification limiters
app.use('/api/homes', homeCreationLimiter);
app.use('/api/users/login', authEndpointLimiter);
app.use('/api/users/register', authEndpointLimiter);
app.use('/api/users/mail-code', authEndpointLimiter);

// ============ REQUEST BODIES ============
// Read only once a write is through the limiters above: 1 MB of JSON by default,
// more only on the routes that need it (middleware/bodyLimits.js).
app.use('/api', require('./middleware/bodyLimits'));
// A body is read through stream callbacks, which don't carry the request's database ledger; continue in it.
app.use('/api', (req, res, next) => dbTiming.resume(req.dbLedger, next));

// ============ API ROUTES ============

// Calendarly public booking flow (own per-route limiters) — mounted before the generic public
// router so /book and /booking paths use bookingWriteLimiter, not the read previewLimiter.
// "This wasn't me" for a verify postcard (FASTVERIFY; its own limiters by IP and by home).
app.use('/api/public/receipts', require('./routes/customerTransactions').publicRouter); // A guest's receipt, by its token (PA-06)
app.use('/api/public', require('./routes/postcardReport'));
app.use('/api/public', require('./routes/schedulingPublic'));

// What Pantopus charges a business, for the pricing pages (public, the same for everyone).
app.use('/api/public/business-fees', require('./routes/publicFees'));
// County pages' answers (public, the same for everyone; their own limiter), before the generic public router.
app.use('/api/public/county-guide', require('./routes/countyGuide'));
// Around you's public news pages (public, the same for everyone; their own limiter), before the generic public router.
app.use('/api/public/news', require('./routes/publicNews'));
// The public directory of businesses (launch key business_directory; its own limiter), before the generic public router.
app.use('/api/public/businesses', require('./routes/publicBusinesses'));

// Public preview endpoints (no auth, rate-limited by IP)
app.use('/api/public', require('./routes/publicSearchPages')); // A listing, a task and the sitemap's list of both
app.use('/api/public', previewLimiter, require('./routes/public'));

// Calendarly host APIs — personal/business via owner_type (home alias under /api/homes/:id/scheduling).
app.use('/api/scheduling', require('./routes/scheduling'));

app.use('/api/users/me/businesses', require('./routes/myBusinesses')); // Businesses that know me (Wave A, U1)
app.use('/api/users/me/phone', require('./routes/userPhone')); // Proving the phone number on your own account
app.use('/api/users', blockRoutes);    // Block routes (must be before userRoutes for /blocked static path)
app.use('/api/users', userRoutes);
app.use('/api/auth', require('./routes/authDevices')); // Persistent login: trusted devices, sessions, resume, step-up
app.use('/api/gigs', require('./routes/gigRequests')); // Asking a helper again, privately; first, so that no other task route answers for such a request
app.use('/api/gigs', magicTaskRoutes);  // Magic Task routes (must be before gigRoutes for static paths)
app.use('/api/gigs', require('./routes/gigSavedSearches')); // P6 saved searches (static paths before /:id)
app.use('/api/gigs', require('./routes/gigTalks')); // Offers for discussion (docs/product/deal-agent)
app.use('/api/gigs', gigRoutes);
app.use('/api/gigs', require('./routes/gigsV2'));     // Gigs MVP v2 endpoints (instant-accept, share-status, etc.)
app.use('/api/v2', require('./routes/offersV2'));      // Offers v2 with scoring & trust capsules
app.use('/api/mailbox/compose', require('./routes/mailCompose'));   // Mail Compose — four-moment flow
app.use('/api/mailbox/stamp-books', require('./routes/mailStamps'));
app.use('/api/mailbox', mailboxRoutes);
app.use('/api/mailbox/v2/mailday', require('./routes/mailDay'));   // My Mail Day physical-mail triage (before v2 so /mailday/* matches)
app.use('/api/mailbox/v2/offers', require('./routes/mailOfferCoupons')); // Local Offers: timed reads, coupons, the in-store QR (Wave E; before v2)
app.use('/api/mailbox/v2', require('./routes/mailOffers')); // Local offers: dismiss / stop a business (Wave E; switch business_mail_campaigns)
app.use('/api/mailbox/v2', require('./routes/mailboxEarn')); // Wave E Earn summary (404 unless mailbox_earn_rewards is open for the person's area)
app.use('/api/mailbox/v2', require('./routes/mailboxV2'));
app.use('/api/mailbox/v2/p2', require('./routes/mailboxV2Phase2'));
app.use('/api/mailbox/v2/p3', require('./routes/mailboxV2Phase3'));
// Mount specialized /api/homes sub-routers before generic homeRoutes (which has /:id)
// so paths like /api/homes/my-ownership-claims don't get captured as an :id.
app.use('/api/homes', require('./routes/homeGuest'));    // Public guest/shared endpoints (no auth)
app.use('/api/homes', require('./routes/homeIam'));
app.use('/api/homes', require('./routes/homeOwnership'));
app.use('/api/homes', require('./routes/homePrivacy'));   // Per-home privacy/security toggles (/:id/privacy)
app.use('/api/homes', require('./routes/homeDocumentFiles')); // Authenticated private document bytes
app.use('/api/homes', require('./routes/placeIntelligence')); // Place dashboard contract (/:id/intelligence)
app.use('/api/homes', require('./routes/residencyLetters')); // Server-attested residency letters (/:id/residency-letters)
app.use('/api/admin/address-review', require('./routes/adminAddressReview')); // SCN-11: manual_review queue
app.use('/api/floor-plan-sheets', require('./routes/floorPlanSheets')); // A building's floor-plan sheet, sent for review
app.use('/api/homes', require('./routes/residencyClaims')); // Scoped live residency claims (/:id/residency-claims)
app.use('/api/homes', require('./routes/fridgeCards'));   // 911-ready household cards (/:id/fridge-cards)
app.use('/api/homes', require('./routes/homeMailPreferences')); // Household local-offer settings (/:homeId/mail-preferences; Wave E)
app.use('/api/homes', require('./routes/mailboxCheck'));  // Mailbox reality check (/:id/mailbox-check)
app.use('/api/homes', require('./routes/homeRecordWatch')); // Rate watch (/:id/record-watch)
app.use('/api/homes', require('./routes/homeRecordPage')); // Home record page (/:id/record)
app.use('/api/homes', require('./routes/blockFounders')); // Founding ranks + postcard invites (/:id/block-founders)
app.use('/api/homes', require('./routes/realRent')); // Real Rent Benchmark contribution (/:id/rent-report)
app.use('/api/identity-check', require('./routes/identityCheck')); // A person's own identity check at Stripe
app.use('/api/homes', require('./routes/homeFastCheck')); // Faster home verification (/:id/verify-options, /:id/fast-check/*)
app.use('/api/homes', require('./routes/unlisted')); // Unlisted removal tracking (/:id/unlisted)
app.use('/api/homes', require('./routes/addressCalendar')); // Address calendar + pickup day (/:id/calendar)
app.use('/api/scout', require('./routes/scout')); // Before-You-Sign Scout (T1, no home)
app.use('/api/homes/:homeId/scheduling', require('./routes/scheduling')); // Calendarly home-scoped (before catch-all /:id)
app.use('/api/homes', homeRoutes);
app.use('/api/posts', postRoutes);
app.use('/api/pen-names', require('./routes/penNames'));  // Made-up names (docs/product/made-up-names/README.md)
app.use('/api/pulse', require('./routes/pulse'));  // Pulse (docs/product/pulse-build/02-contract.md)
app.use('/api/plans', require('./routes/plans'));  // Nearby Plans (404 while the `plans` flag is off)
app.use('/api/crew-days', require('./routes/crewDays'));  // Crew Day: street invitations, private bookings, the crew's route
app.use('/api/moments', require('./routes/moments'));  // Moments (404 MOMENTS_UNAVAILABLE while the `moments` flag is off)
app.use('/api/reinvented', require('./routes/reinvented'));  // Pulse, reinvented (403 PULSE_REINVENTED_OFF while the switch is off for the caller)
app.use('/api/profile-page', require('./routes/profilePage'));  // A profile with sources (on; 404 PROFILE_SOURCES_OFF only after the emergency off, PROFILE_SOURCES=0)
app.use('/api/sports', require('./routes/sports'));  // Sports topic lane (active events)
app.use('/api/files', fileRoutes);
app.use('/api/chat/items', require('./routes/chatItems'));
app.use('/api/chat', chatRoutes);
app.use('/api/calls', require('./routes/calls')); // Voice calls between two people
app.use('/api/payments', payRoutes);
if (process.env.NODE_ENV !== 'production') {
  app.use('/api/debug', debugRoutes);
}
app.use('/api/geo', geoRoutes);
// Wedge Phase 1 — the density-gated Neighborhood door's meter.
app.use('/api/neighborhood', require('./routes/neighborhood'));
app.use('/api/offers', offersRoutes);
app.use('/api/notifications', notificationRoutes);
// P0.8 — feature flags. Mounts both /api/feature-flags/:flagName (read,
// authenticated) and /api/admin/feature-flags/:flagName (write, admin).
app.use('/api', require('./routes/featureFlags'));
app.use('/api/upload', uploadRoutes);        // NEW: S3 upload routes
app.use('/api/reviews', reviewRoutes);       // NEW: Review routes
app.use('/api/transaction-reviews', transactionReviewRoutes); // Transaction reviews (marketplace)
// Mount routers with static paths BEFORE businessRoutes so they don't get
// captured by /:businessId (AUTH-2.2)
app.use('/api/businesses', businessDiscoveryRoutes); // Neighbor trust + discovery search (static: /search, /map)
app.use('/api/businesses', require('./routes/businessListings')); // The business map's catalog listings (switch business_map; static: /listings/*)
app.use('/api/businesses', businessFoundingRoutes); // Founding business offer (static: /founding-offer/status)
app.use('/api/businesses', businessSeatRoutes); // Business Seats — MUST be before businessRoutes (static: /my-seats, /seats/*)
app.use('/api/businesses', businessVerificationRoutes); // Business verification (param: /:businessId/verify/*)
app.use('/api/businesses', require('./routes/businessClaim')); // Find your business, proofs, business file (switches business_claim, business_file)
app.use('/api/businesses', require('./routes/businessCoupons')); // The staff coupon scanner (Wave E; param: /:businessId/coupons/*)
app.use('/api/businesses', require('./routes/mailCampaigns')); // Mail campaign drafts and reach (Wave E; switch business_mail_campaigns)
app.use('/api/businesses', require('./routes/mailCampaignMoney')); // Wave E: fund, pause, resume, end and metrics of a mail campaign (switch business_mail_campaigns)
app.use('/api/businesses', require('./routes/businessMoney')); // Invoices, pay-links, refunds, statement, customers (Wave A)
app.use('/api/businesses', require('./routes/quotes').businessRouter); // Quotes in chat, the business's side (Wave C)
app.use('/api/businesses', require('./routes/localRequests')); // Public tasks shown to a business to quote (switch business_task_leads; param: /:businessId/local-requests)
app.use('/api/businesses', require('./routes/businessItemSearch')); // Wave D: what nearby businesses sell (static: /items/search)
app.use('/api/businesses', require('./routes/businessPosSync').businessRouter); // Wave D: Square, Shopify and Stripe Products sync (param: /:businessId/pos/*)
app.use('/api/quotes', require('./routes/quotes').router); // Quotes in chat: read, accept, decline (Wave C)
const customerTransactions = require('./routes/customerTransactions');
app.use('/api/me/coupons', require('./routes/savedCoupons')); // Saved coupons and their codes, with the mailbox on or off (PA-24)
app.use('/api/me/transactions', customerTransactions.router); // Everything a customer has with businesses, and its receipts (PA-06)
app.use('/api/invoices', customerTransactions.invoiceRouter); // An invoice's receipt, or the invoice itself, as a PDF (PA-06)
app.use('/api/pay-links', require('./routes/payLinks')); // Public pay-link and counter QR pages (Wave A; noindex)
app.use('/api/businesses', require('./routes/businessCatalogImport')); // The 60-second catalog importer (Wave D; param: /:businessId/catalog/import/*)
app.use('/api/businesses', require('./routes/businessOrders').businessRouter); // Storefront orders and ordering settings (Wave D; param: /:businessId/orders/*, /:businessId/commerce-settings)
app.use('/api/businesses', require('./routes/tableRequests').businessRouter); // Tables asked for at a café (param: /:businessId/table-requests)
app.use('/api/table-requests', require('./routes/tableRequests').personRouter); // Asking a café for a table (services/tables)
app.use('/api/orders', require('./routes/businessOrders').buyerRouter); // A buyer's storefront orders (Wave D; /mine before /:orderId; noindex)
app.use('/api/businesses', require('./routes/businessLoyalty').businessRouter); // Punch cards, the owner's setup (Phase C1; param: /:businessId/loyalty)
app.use('/api/loyalty', require('./routes/businessLoyalty').buyerRouter); // A buyer's punch cards (Phase C1; /mine; noindex)
app.use('/api/businesses', require('./routes/businessGiftCards').businessRouter); // Buying a business's gift card (Phase C1; switch business_gift_cards; param: /:businessId/gift-cards)
app.use('/api/gift-cards', require('./routes/businessGiftCards').buyerRouter); // Claiming and listing gift cards (Phase C1; switch business_gift_cards; noindex)
app.use('/api/dispatch/goods', require('./routes/dispatchGoods')); // Dispatch goods (2C: selling, renting, lending, giving away, Demand Watch); before /api/dispatch, whose /:id would take it
app.use('/api/dispatch', require('./routes/dispatch')); // Real-World Dispatch, Stage 2 (switch real_world_dispatch: 404 while off; noindex)
app.use('/api/businesses', businessRoutes);   // Business profile + CRUD (has /:businessId catch-all)
app.use('/api/businesses', businessIamRoutes); // Business IAM (team, roles)
app.use('/api/b', businessPublicPageRoutes);  // Public business page (SEO-friendly)
app.use('/api/pos', require('./routes/businessPosSync').oauthRouter); // Wave D: where Square and Shopify send the browser back (/oauth/:provider/callback)
app.use('/api/go-to', require('./routes/goTo')); // The screens a search asks for (services/goTo)
app.use('/api/tax-appeal', require('./routes/taxAppeal')); // "Tax appeal": whether the county values a home too high, and what to do (services/taxAppeal.js)
app.use('/api/wallet', walletRoutes);          // Wallet/balance
app.use('/api/insights', require('./routes/insights')); // A person's own insights: their money, and what happened to what they shared
app.use('/api/money', require('./routes/money')); // Money loop: To pay count, money cards in chats, request emails
app.use('/api/relationships', relationshipRoutes); // Trust graph (connections)
app.use('/api/privacy', privacyRoutes);            // Privacy settings & blocks (Identity Firewall)
app.use('/api/support', supportFeedbackRoutes);    // In-app feedback (Settings → Help)
if (isIdentityFirewallEnabled()) {
  app.use('/api/local-profiles', localProfileRoutes); // Local Profile identity surface
  app.use('/api/identity-center', identityCenterRoutes); // Private Identity Center + View As
  app.use('/api/identity', identitySearchRoutes); // Profile-safe search and discovery
}
if (isPersonaEnabled()) {
  // P1.5 — owner-only tier CRUD. Mounted FIRST so requests like
  // GET /api/personas/UUID/tiers route here. The router itself rejects
  // non-UUID :id values via next('router'), letting handle-shaped URLs
  // fall through to the public GET /api/personas/:handle/tiers in
  // personaRoutes below. (Express 5 / path-to-regexp 8 dropped the
  // inline :id(regex) shorthand, so the UUID gate lives in the router.)
  app.use('/api/personas/:id/tiers', require('./routes/personaTiers'));
  // P1.7 — Stripe Connect onboarding + status. Same UUID gate pattern.
  app.use('/api/personas/:id/payments', require('./routes/personaPayments'));
  // P1.12 — DM threads + messages. Same UUID gate pattern.
  app.use('/api/personas/:id/dms', require('./routes/personaDms'));
  // P1.13 — fan membership lifecycle (cancel/upgrade/downgrade/refund-request).
  app.use('/api/personas/:id/membership', require('./routes/personaMembership'));
  // P1.14 — persona blocks (creator-driven /fans/:membershipId/block +
  // /blocks list). The router has its OWN UUID gate; mounted at
  // /api/personas/:id last among the UUID-gated routers because its
  // internal paths (/fans/:membershipId/block, /blocks) can't be
  // expressed as more-specific external mounts without conflicting
  // with the others.
  app.use('/api/personas/:id', require('./routes/personaBlocks'));
  app.use('/api/personas', personaRoutes);            // Audience Profile / PublicPersona
}
if (isPersonaBroadcastEnabled()) {
  app.use('/api/broadcast', broadcastChannelRoutes);  // One-way persona broadcast
}
app.use('/api/professional', professionalRoutes);  // Professional mode
app.use('/api/hub', hubRoutes);                        // Hub (Mission Control)
app.use('/api/location', locationRoutes);              // Viewing Location
app.use('/api/listings', require('./routes/privateItems')); // Everything a person sells in one inbox, private matches included (switch deal_private)
app.use('/api/listings', listingItemRoutes);            // Item facts, handoff and offer terms, before /:id
app.use('/api/listings', listingRoutes);                // Marketplace Listings
app.use('/api/listings', listingOfferRoutes);           // Listing Offers
app.use('/api/listings', listingTradeRoutes);           // Listing Trades (nested under listings)
app.use('/api', listingTradeRoutes);                    // Listing Trades (standalone /trades/:tradeId/* actions)
app.use('/api/marketplace', marketplaceRoutes);          // Marketplace (price intel, reputation)
app.use('/api/link-preview', linkPreviewRoutes);         // Link preview (OG metadata extraction)
app.use('/api/saved-places', require('./routes/savedPlaces')); // Saved Places
app.use('/api/saved', require('./routes/saved')); // Everything a person saved, in one list
app.use('/api/around-you', require('./routes/aroundYou'));     // Around you Magazine: Story Reader, topic mutes
app.use('/api/neighbor-messages', require('./routes/neighborMessages')); // Place — verified-only neighbor messaging (W2.6)
app.use('/api/v1/address', require('./routes/addressValidation')); // Address validation pipeline
app.use('/api/v1', require('./routes/landlordTenant'));            // Landlord portal + tenant flows
app.use('/api/admin/street-days', require('./routes/adminCrewDays')); // Crew Days: approvals, problems, the pilot's numbers
app.use('/api/admin/plan-comparison', require('./routes/adminPlanComparison')); // Core, Growth and Pro beside a business's month (reads only)
app.use('/api/admin', require('./routes/admin'));             // Platform admin
app.use('/api/admin/verification', require('./routes/adminVerification')); // Admin verification queue
app.use('/api/admin/orders', require('./routes/adminOrders')); // Support: a customer who can't get their pickup code
app.use('/api/admin/addresses', require('./routes/adminAddresses')); // Support: what we keep of an order's address, removing and keeping it
app.use('/api/admin/reports', require('./routes/adminReports')); // Admin report review queue
app.use('/api/admin/payment-ops', require('./routes/paymentOps')); // Payment ops (stuck detection, manual triggers)
app.use('/api/admin/task-cases', require('./routes/adminTaskCases')); // Support cases of tasks
app.use('/api/admin/around-sources', require('./routes/adminAroundSources')); // Around you: sources for a new county (review)
app.use('/api/admin/business-listing-reports', require('./routes/adminBusinessListingReports')); // The business map: listing reports (accept hides a listing or attaches an override)
app.use('/api/admin/business-listing-overrides', require('./routes/adminBusinessListingReports').overridesRouter); // The business map: direct admin listing overrides
app.use('/api/admin/business-listing-submissions', require('./routes/adminBusinessListingReports').submissionsRouter); // The business map: neighbor-submitted storefronts review queue
app.use('/api/internal/briefing', require('./routes/internalBriefing')); // Lambda briefing scheduler (must be before /api/internal)
app.use('/api/internal', require('./routes/internal'));       // Internal/cron triggers
app.use('/api/ai/week', require('./routes/week'));           // Your week (404 while `your_week` is off)
app.use('/api/ai/away', require('./routes/away'));           // Home while you're away (404 while `home_while_away` is off)
app.use('/api/ai/learning', require('./routes/dealLearning')); // Preferences from one's own choices (404 while `deal_learning` is off)
app.use('/api/ai', aiRoutes);                                // AI Agent (chat, drafts, place brief)
app.use('/api/ideas', require('./routes/ideas'));            // Finding things: one idea at a time (404 while `finding_things` is off)
app.use('/api/activities/support-trains', supportTrainRoutes); // Support Train (activities)

// ============ SOCKET.IO ============

// Make io accessible to route handlers via req.app.get('io')
app.set('io', io);

// A live pass is good only from a page on our own web addresses, so a missing Origin doesn't count here.
chatSocketio(io, { isWebOrigin: (origin) => Boolean(origin) && isAllowedOrigin(origin) });

// ============ ERROR HANDLING ============

// 404 handler
app.use((req, res) => {
  logger.warn(`404 - Route not found: ${req.method} ${req.path}`);
  res.status(404).json({
    error: 'Route not found',
    path: req.path,
    method: req.method
  });
});

// Global error handler
app.use((err, req, res, next) => {
  // Refused origins and rejected uploads are the client's problem, not server faults.
  let status = err.status || err.statusCode || 500;
  let safeMessage = err.message || 'Internal server error';
  // JSON parser messages include fragments of the submitted body, which may
  // contain credentials. Keep that content out of both responses and logs.
  if (err.type === 'entity.parse.failed') {
    status = 400;
    safeMessage = 'Request body must contain valid JSON.';
  } else if (err.type === 'entity.too.large') {
    status = 413;
    safeMessage = 'Request body is too large.';
  } else if (err.message === 'Not allowed by CORS') status = 403;
  else if (err.name === 'MulterError') status = err.code === 'LIMIT_FILE_SIZE' ? 413 : 400;
  else if (/^File type not allowed/.test(err.message || '')) status = 415;

  if (status >= 500) {
    logger.error('Unhandled error', { requestId: req.requestId, error: err.message, stack: err.stack, path: req.path, method: req.method });
  } else {
    logger.warn('Request rejected', { requestId: req.requestId, error: safeMessage, status, path: req.path, method: req.method });
  }

  if (res.headersSent) {
    return next(err);
  }

  // Internal error messages can describe the database or providers; production
  // clients get a generic one for server faults. Only an error the app marked
  // as fixed copy (utils/userFacingError) keeps its message and code; the
  // status alone never does, since provider SDK errors carry their own.
  const userFacing = isUserFacing(err);
  const message = status >= 500 && process.env.NODE_ENV === 'production' && !userFacing
    ? 'Internal server error'
    : safeMessage;
  return res.status(status).json({
    error: message,
    ...(userFacing && typeof err.code === 'string' && { code: err.code }),
    ...(process.env.NODE_ENV === 'development'
      && !['entity.parse.failed', 'entity.too.large'].includes(err.type)
      && { stack: err.stack })
  });
});

// ============ SERVER STARTUP ============

// Phase 0 / P0.1: refuse to boot if the deployment claims PersonaFollow is
// pre-migration (PERSONA_FOLLOW_VIEW_ACTIVE explicitly false). This catches
// the SQL-rolled-back-but-code-not-rolled-back case before the first request
// touches PersonaMembership.
const { assertPersonaFollowViewActive } = require('./utils/personaFollowViewGuard');
assertPersonaFollowViewActive();

const PORT = process.env.PORT || 8000;
const HOST = process.env.HOST || '0.0.0.0'; // 0.0.0.0 = accept connections from LAN (e.g. mobile device)

// Validate address verification config BEFORE accepting traffic. This used to
// run inside the listen callback, so in production the process bound the port,
// began serving requests, and only then process.exit(1)'d on missing keys.
require('./config/addressVerification').validate();

// Notes event-loop lag each second, for the slow-request line (utils/dbTiming.js).
dbTiming.startLagMonitor();

// Prometheus metrics on :9464 inside the container, for the host's Alloy (utils/metrics.js).
require('./utils/metrics').startServer();

// Every call to a paid data vendor is counted, for the daily report.
require('./services/vendorCalls').install();
require('./services/propertyRecords/counts').start('api');

server.listen(PORT, HOST, async () => {
  logger.info(`🚀 Pantopus Backend Server started`, {
    host: HOST,
    port: PORT,
    environment: process.env.NODE_ENV || 'development',
    nodeVersion: process.version
  });

  // Log Supabase connection status
  logger.info('📡 Supabase configuration loaded', {
    url: process.env.SUPABASE_URL ? '✓ Set' : '✗ Missing',
    anonKey: process.env.SUPABASE_ANON_KEY ? '✓ Set' : '✗ Missing',
    serviceKey: process.env.SUPABASE_SERVICE_ROLE_KEY ? '✓ Set' : '✗ Missing'
  });

  // Log AWS S3 status
  logger.info('☁️ AWS S3 configuration', {
    region: process.env.AWS_REGION ? '✓ Set' : '✗ Missing',
    bucket: process.env.AWS_S3_BUCKET_NAME ? '✓ Set' : '✗ Missing',
    accessKey: process.env.AWS_ACCESS_KEY_ID ? '✓ Set' : '✗ Missing',
    secretKey: process.env.AWS_SECRET_ACCESS_KEY ? '✓ Set' : '✗ Missing',
  });

  // Direct database reads (config/directDb.js): their connections open now, not on the first request after a deploy.
  if (process.env.NODE_ENV !== 'test') require('./config/directDb').warmUp();

  // Begin polling the address rollout flags so enforcement posture can be
  // changed at runtime through the admin feature-flag route instead of
  // requiring an environment change and a redeploy.
  require('./utils/addressRolloutFlags').startRolloutFlagRefresh();

  // Usernames made up from email addresses before October 7 stay hidden wherever a name or handle shows.
  if (process.env.NODE_ENV !== 'test') require('./utils/legacyUsernames').startLegacyUsernameRefresh();

  // Compile the AI response schemas ahead of the first draft after a quiet day (staging and production only).
  if (process.env.NODE_ENV !== 'test') {
    require('./services/ai/warmup').startSchemaWarmup();
    require('./services/ai/warmup').startChatKeepWarm();
  }

  require('./services/chatPushDelivery').start();

  // The national business catalog's search file (services/businessCatalog/watcher.js): opened from this host's disk
  // and kept current from its bucket, hourly. Without BUSINESS_CATALOG_PATH or BUSINESS_CATALOG_BUCKET it stays off.
  if (process.env.NODE_ENV !== 'test') {
    require('./services/businessCatalog/watcher').start();
    require('./services/businessMap/reads').warm();
  }

  // Start pg-boss queue workers (Tier 2 jobs)
  // Set PGBOSS_ENABLED=false when running a separate worker container.
  let pgBossBackedJobsStarted = false;
  if (process.env.NODE_ENV !== 'test' && envFlagEnabled('PGBOSS_ENABLED', true)) {
    try {
      const boss = await initPgBoss();
      if (boss) {
        await registerPgBossJobs(boss);
        pgBossBackedJobsStarted = true;
      }
    } catch (err) {
      logger.error('[pg-boss] Failed to initialize:', { error: err.message, stack: err.stack });
      // pg-boss failure should not prevent server from running —
      // Tier 2 jobs fall back to node-cron (still registered below)
    }
  }

  // Start cron-based jobs unless a deployment runs them in a separate worker.
  if (envFlagEnabled('CRON_ENABLED', true)) {
    startJobs({ skipPgBossBackedJobs: pgBossBackedJobsStarted });
  } else {
    logger.info('[CRON] Skipping job startup because CRON_ENABLED=false');
  }
});

// ============ GRACEFUL SHUTDOWN ============

// A release stops this process after its proxy sends new requests to the next
// one (scripts/deploy/backend.sh), so requests already running may finish: an
// agent turn takes up to 45 s, a storage upload up to 60 s.
const SHUTDOWN_GRACE_MS = 60_000;

let shuttingDown = false;
const gracefulShutdown = async (signal) => {
  if (shuttingDown) {
    logger.info(`${signal} received while shutdown already in progress`);
    return;
  }
  shuttingDown = true;
  logger.info(`${signal} received, starting graceful shutdown`);

  // Force shutdown if requests are still running after the grace period
  const forceTimer = setTimeout(() => {
    logger.error('Forced shutdown due to timeout');
    process.exit(1);
  }, SHUTDOWN_GRACE_MS);
  forceTimer.unref?.();

  // Stop scheduled cron ticks and pg-boss workers first (allows in-flight jobs to complete)
  stopJobs();
  await stopPgBoss().catch((err) => {
    logger.error('[pg-boss] Error during shutdown:', { error: err.message });
  });
  require('./services/chatPushDelivery').stop();
  await require('./services/syncChangedService').stop();
  await require('./services/propertyRecords/counts').flush();

  // Disconnect Socket.io clients first: an open socket would keep the HTTP
  // server from closing until the timeout. They reconnect, to the new process
  // during a release. io.close() then closes the HTTP server, which stops
  // accepting connections and lets running requests finish.
  io.close(() => {
    logger.info('Socket.io and HTTP server closed');
    // The push senders and the direct-read pool serve requests, so they close only once the running ones are done:
    // closed before, a request still running would open a new pool and a new connection to Apple.
    require('./services/push/apnsClient').close();
    require('./services/push/fcmClient').close();
    require('./config/directDb').close().then(() => tracing.flush()).finally(() => {
      clearTimeout(forceTimer);
      process.exit(0);
    });
  });
};

// Listen for termination signals
process.on('SIGTERM', () => gracefulShutdown('SIGTERM'));
process.on('SIGINT', () => gracefulShutdown('SIGINT'));

// Handle uncaught exceptions
process.on('uncaughtException', (err) => {
  logger.error('Uncaught Exception', {
    error: err.message,
    stack: err.stack
  });
  process.exit(1);
});

// Handle unhandled promise rejections
process.on('unhandledRejection', (reason, promise) => {
  logger.error('Unhandled Rejection', {
    reason: reason,
    promise: promise
  });
  process.exit(1);
});

module.exports = { app, server, io };
