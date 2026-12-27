const crypto = require('crypto');
const express = require('express');
const router = express.Router();
const supabaseAdmin = require('../config/supabaseAdmin');
const logger = require('../utils/logger');
const geo = require('../services/geo');
const signedOutBudget = require('../services/geo/signedOutBudget');
const optionalAuth = require('../middleware/optionalAuth');
const rateLimit = require('express-rate-limit');
const { clientIpKey } = require('../utils/clientIpKey');
const { placeLookupKey, placeLookupLimiter, shareCardRenderLimiter } = require('../middleware/rateLimiter');
const { getDensityBucket } = require('../services/place/densityReader');
const {
  geocodeToTractCached,
  fetchCensusACS,
  fetchFloodZone,
} = require('../services/ai/neighborhoodProfileService');
const { readThrough } = require('../services/placeSectionCache');
const nfipPremiumService = require('../services/nfipPremiumService');
const unlistedService = require('../services/unlistedService');
const placeSectionAdapters = require('../services/placeSectionAdapters');
const { encodeGeohash, encodeGeohash6 } = require('../utils/geohash');
const { GeoCache } = require('../utils/geoCache');
const placePreviewService = require('../services/placePreviewService');
const lookupMoney = require('../services/place/lookupMoney');
const lookupReading = require('../services/ai/lookupReading');
const { nextAppealDeadline } = require('../data/appealPrograms');
const homeRecordService = require('../services/homeRecord');
const homeRecordAerial = require('../services/homeRecord/aerial');
const { withinBudget } = require('../services/placeIntelligenceService');
const { foundingSlotsOpen } = require('../services/place/foundingWindow');
const { recordFunnelEvent, CLIENT_POSTABLE_EVENT_TYPES } = require('../services/funnelEvents');
const { resolveUsState } = require('../utils/usState');
const featureFlagService = require('../services/featureFlagService');
const { isLaunchFeatureEnabled } = require('../utils/featureFlags');
const { applyLocationPrivacy } = require('../services/marketplace/locationPrivacy');
const { budgetOf } = require('../utils/wantedBudget');
const ballotSummary = require('../services/ballot/summary');
const ballotGovernments = require('../services/ballot/governments');
const { publicPlan } = require('../services/plans/planPublic');
const planInvites = require('../services/plans/planInvites');
const planGuests = require('../services/plans/planGuests');

// ============================================================
// Public Preview Endpoints
// No authentication required. Returns sanitized data only —
// no user IDs, no exact addresses, no PII.
// ============================================================

// ── A purchase made without an account (services/guestCheckout.js) ──────────
// POST /api/public/guest-receipt { guest_receipt_token }: the paid screen again, and the token that saves it.
// POST /api/public/guest-claim/preview { claim_token }: what is being saved, before signing in.
// POST /api/public/guest-claim { claim_token }, signed in: saves it to the account, once.
// Tokens ride in the body only, so they stay out of URLs and logs.
const guestCheckout = require('../services/guestCheckout');

const guestAnswer = (label, handler) => async (req, res) => {
  res.set('X-Robots-Tag', 'noindex, nofollow');
  res.set('Referrer-Policy', 'no-referrer');
  try {
    return res.json(await handler(req));
  } catch (err) {
    if (err?.statusCode) return res.status(err.statusCode).json({ error: err.code, message: err.message });
    console.error(`[public/${label}] failed:`, err.message);
    return res.status(503).json({ error: 'UNAVAILABLE', message: 'Something went wrong. Please try again.' });
  }
};
router.post('/guest-receipt', guestAnswer('guest-receipt', (req) => guestCheckout.openReceipt(req.body?.guest_receipt_token)));
router.post('/guest-claim/preview', guestAnswer('guest-claim/preview', (req) => guestCheckout.claimPreview(req.body?.claim_token)));
router.post('/guest-claim', require('../middleware/verifyToken'), guestAnswer('guest-claim', (req) => guestCheckout.saveToAccount(req.body?.claim_token, req.user.id)));

// ── GET /api/public/deals-in-use ─────────────────────────────
// What the privacy page speaks of, of the deal agent's parts: whether each is in use at all. Never for whom.
router.get('/deals-in-use', async (req, res) => {
  res.set('Cache-Control', 'no-store');
  try {
    return res.json(await require('../services/deals/switches').inUse());
  } catch (err) {
    logger.warn('public.deals_in_use_unread', { error: err.message });
    return res.status(503).json({ error: 'This can’t be read right now.' });
  }
});

// ── GET /api/public/plans/:id[?invite=<token>] ──────────────
// Nearby Plans share page (web /plans/:id). Area only: no host user id, no
// point, no viewer; a playdate answers only its kind and city (planPublic.js).
// With an invitation's token, `invite` says whose it is and, for an email
// invitation, a hint of the address to sign up with (planInvites.publicInvite).
//
// Plans for the holidays (H1): also `open` (the plan's open link) and `guest` (a guest's own key, else the web's
// HttpOnly cookie for this plan), which add `answer` and `for_guest` (planGuests.forPage).
router.get('/plans/:id', async (req, res) => {
  res.set('Cache-Control', 'no-store');
  try {
    const token = typeof req.query.invite === 'string' ? req.query.invite : null;
    const openToken = typeof req.query.open === 'string' ? req.query.open : null;
    const guestKey = typeof req.query.guest === 'string' ? req.query.guest : guestCookie(req);
    const plan = await publicPlan(req.params.id, { inviteToken: token, openToken, guestKey });
    if (!plan) return res.status(404).json({ error: 'not_found', message: "This plan isn't available." });
    // A removed guest's key on a private plan: the invitation is no longer open, and nothing else.
    if (plan.removed && !plan.kind) return res.json({ private: true, removed: true });
    // A private plan without a live invitation: the page says it is private, and nothing else is read or counted.
    if (plan.private && !plan.kind) return res.json({ private: true });
    const invite = token ? await planInvites.publicInvite(req.params.id, token) : null;
    // A picture for a link preview (the web's own server, with the edge secret) is not someone opening the plan.
    const shareCard = req.viaWebEdge === true && req.get('x-pantopus-share-card') === '1';
    if (!shareCard) recordFunnelEvent('plan_share_opened', { meta: { plan_id: req.params.id, kind: plan.kind, ...(invite ? { invite: invite.channel } : {}) } });
    return res.json(invite ? { ...plan, invite } : plan);
  } catch (err) {
    console.error('[public/plans] failed:', err.message);
    return res.status(500).json({ error: 'server_error', message: 'Something went wrong. Please try again.' });
  }
});

// ── Answers without an account (Plans for the holidays, H1) ──
// The guest's key rides in the HttpOnly cookie the answer sets (planGuests.cookieName), or as `guest`.
function guestCookie(req) {
  const value = req.cookies?.[planGuests.cookieName(req.params.id)];
  return planGuests.isKey(value) ? value : null;
}

function planError(res, err, where) {
  const { PlanError } = require('../services/plans/planActions');
  if (err instanceof PlanError) return res.status(err.status).json({ error: err.code, message: err.message, ...err.extra });
  console.error(`[public/plans/${where}] failed:`, err.message);
  return res.status(500).json({ error: 'server_error', message: 'Something went wrong. Please try again.' });
}

function answered(req, res, result) {
  res.set('Cache-Control', 'no-store');
  // The key comes back in a browser only away from a home, on the first answer: kept in an HttpOnly cookie for this
  // plan, and left out of the body the page reads.
  if (result.set_cookie && result.guest) {
    res.cookie(planGuests.cookieName(req.params.id), result.guest, planGuests.cookieOptions(process.env.NODE_ENV === 'production'));
  }
  const { set_cookie: _set, guest, ...body } = result;
  return res.json({ ...body, has_key: Boolean(guest) });
}

// POST /api/public/plans/:id/answers { open | invite | guest, name, adults, kids, email, answer: in | maybe | cant }
router.post('/plans/:id/answers', async (req, res) => {
  try {
    const result = await planGuests.answer(req.params.id, req.body || {}, { cookieKey: guestCookie(req) });
    return answered(req, res, result);
  } catch (err) {
    return planError(res, err, 'answers');
  }
});

// PATCH /api/public/plans/:id/answers/mine { guest?, answer?, name?, adults?, kids? }: the guest changes their answer.
router.patch('/plans/:id/answers/mine', async (req, res) => {
  try {
    const result = await planGuests.answer(req.params.id, req.body || {}, { cookieKey: guestCookie(req), patch: true });
    return answered(req, res, result);
  } catch (err) {
    return planError(res, err, 'answers_mine');
  }
});

// ── The bring list for a guest without an account (H2): their key as `guest`, else the cookie ──
function guestKeyOf(req) {
  return planGuests.isKey(req.body?.guest) ? req.body.guest : guestCookie(req);
}

// POST | DELETE /api/public/plans/:id/bring/:itemId/claim: claim an item, or give it back. Answers { bring }.
router.post('/plans/:id/bring/:itemId/claim', async (req, res) => {
  res.set('Cache-Control', 'no-store');
  try {
    return res.json(await require('../services/plans/planBring').guestClaim(req.params.id, guestKeyOf(req), req.params.itemId));
  } catch (err) {
    return planError(res, err, 'bring_claim');
  }
});
router.delete('/plans/:id/bring/:itemId/claim', async (req, res) => {
  res.set('Cache-Control', 'no-store');
  try {
    return res.json(await require('../services/plans/planBring').guestGiveBack(req.params.id, guestKeyOf(req), req.params.itemId));
  } catch (err) {
    return planError(res, err, 'bring_give_back');
  }
});

// POST /api/public/plans/:id/bring/items { label, note? }: add one thing they'll bring (when guests may add).
router.post('/plans/:id/bring/items', async (req, res) => {
  res.set('Cache-Control', 'no-store');
  try {
    return res.json(await require('../services/plans/planBring').guestAdd(req.params.id, guestKeyOf(req), req.body || {}));
  } catch (err) {
    return planError(res, err, 'bring_add');
  }
});

// ── Find a date (the extras): a guest without an account ticks the times that work, by a way in or their key ──
// PUT /api/public/plans/:id/dates/mine { open | invite | guest, name, adults, kids, email, options }. Answers
// { state: 'saved' | 'check_email', mine, has_key }; away from a home the first answer's key is set in the cookie.
router.put('/plans/:id/dates/mine', async (req, res) => {
  try {
    const result = await planGuests.answerDates(req.params.id, req.body || {}, { cookieKey: guestCookie(req) });
    return answered(req, res, result);
  } catch (err) {
    return planError(res, err, 'dates_mine');
  }
});

// ── One person pays for the group (the extras): the buyer's link's page, before signing in ──
// GET /api/public/plans/:id/spot?token=. Answers { spot: { from, text, left, open, button, closed_text } }; joining
// takes an account (POST /api/plans/:id/requests/claim-spot).
router.get('/plans/:id/spot', async (req, res) => {
  res.set('Cache-Control', 'no-store');
  try {
    return res.json(await require('../services/plans/planGroupPay').readLink(req.params.id, req.query.token));
  } catch (err) {
    return planError(res, err, 'group_pay_link');
  }
});

// ── Photos afterwards (the extras): a guest without an account who was in looks, by their key ──
// GET /api/public/plans/:id/photos. Answers the grid (links signed for minutes) with "Add yours in the app."
router.get('/plans/:id/photos', async (req, res) => {
  res.set('Cache-Control', 'no-store');
  try {
    const key = planGuests.isKey(req.query.guest) ? req.query.guest : guestCookie(req);
    return res.json(await require('../services/plans/planPhotos').guestList(req.params.id, key));
  } catch (err) {
    return planError(res, err, 'photos');
  }
});

// ── The gift exchange (the extras): a guest without an account who is in joins, by their key ──
// POST /api/public/plans/:id/gift/join { wish }, PATCH | DELETE /api/public/plans/:id/gift/mine. Answers { gift }.
const giftPublic = (method, path, label, handler) => router[method](path, async (req, res) => {
  res.set('Cache-Control', 'no-store');
  try {
    return res.json(await handler(req));
  } catch (err) {
    return planError(res, err, label);
  }
});
giftPublic('post', '/plans/:id/gift/join', 'gift_join', (req) => require('../services/plans/planGift').guestJoin(req.params.id, guestKeyOf(req), req.body || {}));
giftPublic('patch', '/plans/:id/gift/mine', 'gift_wish', (req) => require('../services/plans/planGift').guestSetWish(req.params.id, guestKeyOf(req), req.body || {}));
giftPublic('delete', '/plans/:id/gift/mine', 'gift_leave', (req) => require('../services/plans/planGift').guestLeave(req.params.id, guestKeyOf(req)));

// ── Chip in (the extras): a guest without an account who is in says they paid the host, by their key ──
// POST | DELETE /api/public/plans/:id/chip-in/paid. Answers { chip_in }.
router.post('/plans/:id/chip-in/paid', async (req, res) => {
  res.set('Cache-Control', 'no-store');
  try {
    return res.json(await require('../services/plans/planChipIn').guestMarkPaid(req.params.id, guestKeyOf(req), true));
  } catch (err) {
    return planError(res, err, 'chip_in_paid');
  }
});
router.delete('/plans/:id/chip-in/paid', async (req, res) => {
  res.set('Cache-Control', 'no-store');
  try {
    return res.json(await require('../services/plans/planChipIn').guestMarkPaid(req.params.id, guestKeyOf(req), false));
  } catch (err) {
    return planError(res, err, 'chip_in_unpaid');
  }
});

// ── A paid spot without an account (services/plans/planGuestSpots.js) ──────
// POST /api/public/plans/:id/spots/quote { party_size, kids_count? }: the price. .../pay { guest_email, guest_name,
// client_request_id, party_size, kids_count? }: the payment sheet and a receipt token. .../confirm and .../leave
// { guest_receipt_token }: { spot }.
const spotRoute = (what, ...limits) => router.post(`/plans/:id/spots/${what}`, ...limits, async (req, res) => {
  res.set('Cache-Control', 'no-store');
  try {
    return res.json(await require('../services/plans/planGuestSpots')[what](req.params.id, req.body || {}, { io: req.app.get('io') }));
  } catch (err) {
    // What guestCheckout itself refuses (an email, a limit), in the plans' shape.
    if (err?.statusCode && err.code) return res.status(err.statusCode).json({ error: err.code, message: err.message, ...(err.field ? { field: err.field } : {}) });
    return planError(res, err, `spots_${what}`);
  }
});
spotRoute('quote');
spotRoute('pay', guestCheckout.guestStartLimiter);
spotRoute('confirm');
spotRoute('leave');

// ── POST /api/public/plans/invites/unsubscribe ──────────────
// "Don't send me invitations" from a Plans invitation email: { token } from the
// web page, or the mail app's one-click POST to …/unsubscribe/:token (RFC 8058).
// Every invitation row for the address stops emails to it.
async function unsubscribeInvites(token, res) {
  try {
    const done = await planInvites.unsubscribe(token);
    if (!done) return res.status(404).json({ error: 'not_found', message: 'This link isn’t valid.' });
    return res.json({ ok: true, email_hint: done.email_hint });
  } catch (err) {
    console.error('[public/plans/unsubscribe] failed:', err.message);
    return res.status(500).json({ error: 'server_error', message: 'Something went wrong. Please try again.' });
  }
}
router.post('/plans/invites/unsubscribe', (req, res) => unsubscribeInvites(req.body?.token, res));
router.post('/plans/invites/unsubscribe/:token', (req, res) => unsubscribeInvites(req.params.token, res));

// ── GET /api/public/gigs/:id ────────────────────────────────
router.get('/gigs/:id', async (req, res) => {
  try {
    const { id } = req.params;

    const { data: gig, error } = await supabaseAdmin
      .from('Gig')
      .select('id, title, description, category, price, price_max, city, state, status, created_at')
      .eq('id', id)
      .single();

    if (error || !gig) {
      return res.status(404).json({ error: 'Not found' });
    }

    const isExpired = gig.status === 'completed' || gig.status === 'cancelled' || gig.status === 'expired';

    res.json({
      id: gig.id,
      title: gig.title,
      description: isExpired ? null : (gig.description || '').slice(0, 300),
      category: gig.category,
      price_min: gig.price || null,
      price_max: gig.price_max || null,
      city: gig.city,
      state: gig.state,
      status: gig.status,
      is_expired: isExpired,
      created_at: gig.created_at,
    });
  } catch (err) {
    console.error('[public/gigs] Error:', err.message);
    res.status(500).json({ error: 'Internal server error' });
  }
});

// ── GET /api/public/listings/:id ────────────────────────────
// What is for sale, without its seller, its offers or a point on the map. A draft, one taken down or one past its end isn't there, and nothing
// is while the Marketplace is off. A sold one says so, without its description.
const FOR_SALE = new Set(['active', 'pending_pickup', 'reserved']);
const SOLD = new Set(['sold', 'traded']);
router.get('/listings/:id', async (req, res) => {
  try {
    if (!isLaunchFeatureEnabled('marketplace')) return res.status(404).json({ error: 'Not found' });
    const { data: row, error } = await supabaseAdmin
      .from('Listing')
      .select('id, title, description, price, is_free, is_wanted, budget_max, condition, location_name, location_precision, reveal_policy, status, media_urls, media_types, expires_at, created_at')
      .eq('id', req.params.id)
      .maybeSingle();

    const isSold = SOLD.has(row?.status);
    if (error || !row || !(isSold || FOR_SALE.has(row.status))
      || (row.status === 'active' && row.expires_at && Date.parse(row.expires_at) <= Date.now())) {
      return res.status(404).json({ error: 'Not found' });
    }

    const listing = applyLocationPrivacy(row, null);
    const photo = (listing.media_urls || []).find((_url, i) => (listing.media_types?.[i] || 'image') !== 'video');
    return res.json({
      id: listing.id,
      title: listing.title,
      description: isSold ? null : (listing.description || '').slice(0, 300),
      price: listing.price,
      currency: 'USD',
      is_free: Boolean(listing.is_free),
      is_wanted: Boolean(listing.is_wanted),
      budget_max: listing.is_wanted ? budgetOf(listing) : null,
      condition: listing.condition,
      location_name: listing.location_name,
      status: listing.status,
      is_sold: isSold,
      photo_url: photo || null,
      created_at: listing.created_at,
    });
  } catch (err) {
    console.error('[public/listings] Error:', err.message);
    return res.status(500).json({ error: 'Internal server error' });
  }
});

// ============================================================
// GET /api/public/place — anonymous T0 "Place" preview
//
// The signed-out, one-shot demonstration of "what's true about your
// address." Returns the FULL free Band-A snapshot (Wedge v2, D1):
//   • free      — the original mini-shape native clients decode:
//                 flood (FEMA), density BUCKET (never a count), area teaser
//   • sections  — every Band-A layer as PlaceIntelligence envelopes: today
//                 (weather / air / alerts / sun), risk (flood / seismic /
//                 wildfire), health (radon / water / EPA facilities), block
//                 (density / census), money (HUD rent band), civic
//   • aha       — the one most non-obvious fact for this spot (see
//                 placePreviewService.pickAha)
// Only Band B (ATTOM exact property facts, paid) stays a *locked
// descriptor*. The account's reasons are save / claim / every morning —
// a one-shot snapshot of public data leaks none of them.
//
// Privacy (the §4 anti-leak rule):
//   • No auth.   • No ATTOM (no propertyDataService).   • No PII / exact home record.
//   • The PREVIEW persists nothing: no saved place, no per-user / per-address
//     row, NO DB writes at all — close + reopen still hits the wall.
//
// Caching (anonymous + location-keyed; the typed ADDRESS never persists):
//   • geocode → in-memory ONLY, keyed by the typed address, short TTL —
//     both the §4 anti-leak rule (no per-address trail in the database)
//     and Mapbox's "temporary result" terms forbid persisting it.
//   • flood / census teaser → facts about LAND, not about a search:
//     in-memory L1 (24 h) over the shared PlaceSectionCache L2 (90 d,
//     geohash-keyed DB rows — the same store the authed dashboard uses),
//     with the expired row served when the provider is down.
//   • density → read live (its own job refreshes it every 15 min).
// Each source degrades on its own; only positive results are cached. We call
// the stateless fetchers directly (not getProfile) so the preview neither
// writes the shared profile cache nor triggers the Walk Score dependency.
//
// Statuses: ready | partial | unsupported_region | could_not_place, and
// HTTP 429 when a limit says no:
//   • PLACE_LOOKUP_LIMIT — five lookups a day per account, else per network
//     (placeLookupLimiter); a person's own repeat within ten minutes is free;
//   • GEO_BUSY — the hourly Mapbox budget for everyone signed out is spent
//     (services/geo/signedOutBudget.js);
//   • the mount-level previewLimiter (60 a minute per IP) as before.
// ============================================================

// Density buckets are floored server-side from the raw verified-home count so
// the response can describe activity qualitatively without ever exposing a
// number (the §4.1 k-anon rule).
//
// This file used to carry its own thresholds ({growing:10, few:3, forming:1}),
// a THIRD implementation of the same primitive — and the loosest of the
// three, on the only UNAUTHENTICATED surface: a public `forming` meant the
// cell held exactly 1–2 verified users. It now shares the audited helper, so
// the floor is genuinely universal rather than merely claimed to be.
//
// This is strictly more conservative than before (cells of 3–9 now read
// `forming` rather than `few`), so nothing that was private became public.
// Preview-facing labels: below the floor the card is an invitation, not
// an absence (Wedge v2: the density card never shows a zero).
const DENSITY_LABELS = placePreviewService.PREVIEW_DENSITY_LABELS;

// Everything outside the free demonstration subset, described so the client
// can render the locked cards + soft-wall. `unlock` is the tier that actually
// opens the section (account = T1, claim = T3); `band` is the §9 sensitivity.
const LOCKED_SECTIONS = [
  {
    id: 'home_details', group: 'your_home', title: 'Home details & value', band: 'B', unlock: 'claim',
    reason: "Claim this address to see the home's exact record and value.",
  },
];

// Coarse US bounding boxes (continental + AK + HI + PR/USVI). The geocoder is
// already locked to country=us, so a non-US address typically returns nothing;
// this is a string-free secondary guard against a fuzzy out-of-coverage hit.
function isLikelyUS(lat, lng) {
  if (lat >= 24.5 && lat <= 49.5 && lng >= -125 && lng <= -66.9) return true; // continental
  if (lat >= 51 && lat <= 71.6 && lng >= -179.5 && lng <= -129) return true;  // Alaska
  if (lat >= 18.9 && lat <= 22.3 && lng >= -160.3 && lng <= -154.7) return true; // Hawaii
  if (lat >= 17.6 && lat <= 18.6 && lng >= -67.4 && lng <= -64.5) return true; // PR / USVI
  return false;
}

function clip(value, max = 120) {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  if (!trimmed) return null;
  return trimmed.length > max ? trimmed.slice(0, max) : trimmed;
}

// Dedicated in-memory cache for the preview's free facts. Isolated from the
// shared mapbox-resolve cache (utils/geoCache singleton) so neither evicts the
// other. Holds only anonymous, location-keyed public facts — nothing per-user,
// nothing on disk or in the DB.
const previewCache = new GeoCache(5000);

// Geocode is kept short to respect Mapbox's "temporary result" terms; FEMA
// flood zones and Census tract data change rarely, so they live a day. Flood is
// keyed finely (zones can vary over ~100m near water); the Census teaser is
// area-level by nature, so a coarse key is correct.
const GEO_TTL_MS = 10 * 60 * 1000;       // 10 min — Mapbox temporary results
const AREA_TTL_MS = 24 * 60 * 60 * 1000; // 24 h  — FEMA / Census are stable
const FLOOD_GEOHASH_PRECISION = 8;       // ~38m

const geoKey = (address) => `geo:${address.toLowerCase().replace(/\s+/g, ' ')}`;

// Geocode an address to a US point via services/geo (country=us). Returns a
// sanitized, area-level place identity, or a failure carrying its REASON.
//
// The reason matters. Three of the four failure branches mean "we could not
// place what you typed" and exactly one means "this is not in the United
// States" — and callers that collapse them tell a US resident, confidently,
// that the product is not for them. Every caller must branch on `reason`:
//   'unplaceable'   → no result, or nonsense coordinates
//   'lookup_failed' → the geocoder could not answer (down, no key, rate limit)
//   'outside_us'    → we placed it, and it is genuinely not in the US
//   'busy'          → a signed-out lookup the hourly Mapbox budget refused
//                     (only when `signedOut`; nothing was sent to Mapbox)
async function geocodeUsAddress(address, { signedOut = false } = {}) {
  const key = geoKey(address);
  const cached = previewCache.get(key);
  if (cached) return cached;

  if (signedOut && !signedOutBudget.take()) return { ok: false, reason: 'busy' };

  let result;
  try {
    result = await geo.forwardGeocode(address);
  } catch (err) {
    // No-result and infra failures both land here; only the provider's
    // GEO_NO_RESULT means the address isn't placeable. Failures are NOT
    // cached: a retry must be able to reach the geocoder again.
    console.warn('[public/place] geocode failed:', err.message);
    return { ok: false, reason: err && err.code === 'GEO_NO_RESULT' ? 'unplaceable' : 'lookup_failed' };
  }

  if (!result) return { ok: false, reason: 'unplaceable' };

  const lat = Number(result.latitude);
  const lng = Number(result.longitude);
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return { ok: false, reason: 'unplaceable' };
  // The ONLY branch that means what "unsupported_region" says.
  if (!isLikelyUS(lat, lng)) return { ok: false, reason: 'outside_us' };

  const place = {
    ok: true,
    lat,
    lng,
    line: clip(result.address),
    city: clip(result.city),
    // The geo provider already uppercases the 2-letter US state code; don't
    // re-case it (that would turn a rare full-name fallback into "OREGON").
    state: clip(result.state, 24),
    zipcode: clip(result.zipcode, 12),
  };
  previewCache.set(key, place, GEO_TTL_MS);
  return place;
}

// Flood — FEMA zone for a point. Two cache layers, both anonymous and
// location-keyed (a fact about LAND, never about a search):
//   L1 in-memory (24 h)  → hot path, per instance
//   L2 PlaceSectionCache (90 d, DB) → shared across instances/restarts,
//      with the expired row served if FEMA is down (database-first).
// Null: no flood map covers the point. FEMA that couldn't be asked throws.
// The typed ADDRESS and its geocode still never touch the database
// (§4 anti-leak + Mapbox temporary-result terms).
async function fetchFloodCached(lat, lng) {
  const gh = encodeGeohash(lat, lng, FLOOD_GEOHASH_PRECISION);
  // v2: the zone's subtype (shaded or unshaded Zone X) is kept since Nov 26, so older copies without it aren't served.
  const key = `flood:v2:${gh}`;
  const cached = previewCache.get(key);
  if (cached) return cached;

  try {
    const { payload } = await readThrough({
      cacheKey: `geo:${gh}`,
      // v2 since Nov 26: rows now keep FEMA's zone subtype; only flood rows move (the key is per section).
      sectionId: '_flood_zone_v2',
      ttlMs: 90 * 24 * 60 * 60 * 1000,
      fetch: async () => {
        const flood = await fetchFloodZone(lat, lng, { throwOnFailure: true });
        return flood && flood.flood_zone ? flood : null;
      },
    });
    if (payload) previewCache.set(key, payload, AREA_TTL_MS);
    return payload;
  } catch (err) {
    console.warn('[public/place] flood lookup failed:', err.message);
    throw err;
  }
}

// Census tract teaser — area-level medians only (NOT an exact home record,
// NOT ATTOM). Same two-layer caching as flood; the tract resolution itself
// is persistently cached too (geocodeToTractCached — effectively permanent).
//
// The teaser also carries the tract's median real estate taxes (B25103_001E,
// the money card's tax figure), from the same ACS call. A row stored before it
// did is served as it is, and refreshed once in the background, so no lookup
// waits on the Census for it.
const CENSUS_TEASER_TTL_MS = 90 * 24 * 60 * 60 * 1000;
const hasTaxField = (payload) => Boolean(payload) && Object.prototype.hasOwnProperty.call(payload, 'median_real_estate_taxes');
const censusRefreshing = new Set();

function censusTeaserFetch(lat, lng, resolveTract) {
  return async () => {
    const tract = resolveTract ? await resolveTract() : await geocodeToTractCached(lat, lng);
    if (!tract) return null;
    const { tractId, stateCode, countyCode } = tract;
    const tractCode = tractId.slice(stateCode.length + countyCode.length);
    const acs = await fetchCensusACS(stateCode, countyCode, tractCode);
    if (!acs) return null;
    const teaser = {
      median_year_built: acs.median_year_built ?? null,
      median_home_value: acs.median_home_value ?? null,
      median_real_estate_taxes: acs.median_real_estate_taxes ?? null,
    };
    return teaser.median_year_built != null || teaser.median_home_value != null ? teaser : null;
  };
}

function refreshCensusTeaser(lat, lng, key) {
  const cell = encodeGeohash6(lat, lng);
  if (censusRefreshing.has(cell)) return;
  censusRefreshing.add(cell);
  readThrough({
    cacheKey: `geo:${cell}`,
    sectionId: '_census_teaser',
    ttlMs: CENSUS_TEASER_TTL_MS,
    // An older row (no tax field) counts as missing here, so this one fetch rewrites it.
    isUsable: (payload) => hasTaxField(payload),
    fetch: censusTeaserFetch(lat, lng, null),
  })
    .then(({ payload }) => { if (hasTaxField(payload)) previewCache.set(key, payload, AREA_TTL_MS); })
    .catch((err) => console.warn('[public/place] census teaser refresh failed:', err.message))
    .finally(() => censusRefreshing.delete(cell));
}

async function fetchCensusTeaserCached(lat, lng, resolveTract) {
  const key = `census:${encodeGeohash6(lat, lng)}`;
  const cached = previewCache.get(key);
  if (cached) return cached;

  try {
    const { payload } = await readThrough({
      cacheKey: `geo:${encodeGeohash6(lat, lng)}`,
      sectionId: '_census_teaser',
      ttlMs: CENSUS_TEASER_TTL_MS,
      fetch: censusTeaserFetch(lat, lng, resolveTract),
    });
    if (payload) {
      previewCache.set(key, payload, AREA_TTL_MS);
      if (!hasTaxField(payload) && lookupMoney.enabled()) refreshCensusTeaser(lat, lng, key);
    }
    return payload;
  } catch (err) {
    console.warn('[public/place] census teaser failed:', err.message);
    return null;
  }
}

// ── The money lead (Wave 4) ──────────────────────────────────
//
// The anonymous preview used to open with data tiles — a flood zone
// letter, a census median, a density bucket. Zillow and Ownwell proved
// the highest-converting address ask leads with a DOLLAR figure, so this
// composes the strongest real number available for the address and the
// preview leads with it.
//
// Everything here is free and public: the NFIP tract benchmark (already
// warmed by the background job, read cache-only so the request path
// never waits on OpenFEMA) and HUD's county Fair Market Rent. No ATTOM,
// no account, no persistence — exactly the same promise the rest of the
// preview makes.
//
// Honesty rules, because a dollar figure is the most believable thing on
// a page and the easiest to overclaim:
//   * every figure states its SCOPE (a tract, a county) — never "your
//     home", which we do not know at T0;
//   * a benchmark is never called a quote or a payment;
//   * when nothing is available the preview falls back to the tiles
//     rather than inventing a number.
async function fetchMoneyLeadCached(lat, lng, resolveTract) {
  const key = `money:${encodeGeohash6(lat, lng)}`;
  const cached = previewCache.get(key);
  if (cached !== undefined) return cached;

  let lead = null;
  try {
    const tract = resolveTract ? await resolveTract() : await geocodeToTractCached(lat, lng);
    if (tract) {
      // LOOKUPORDER: the county rent figure is no longer the dollar card (it
      // stays in the Money signals group); the card is the home's area value
      // (lookupMoney) and, where there is none, the flood premium below. With
      // LOOKUP_MONEY=off the card is what it was, rent included.
      const rentLead = !lookupMoney.enabled();
      const [nfip, fmr] = await Promise.all([
        // enqueue: false — an anonymous drive-by must not take a slot in
        // the warm queue ahead of a tract someone actually lives in.
        placeSectionAdapters.nfipBenchmarkAt({ lat, lng, tractId: tract.tractId }, { enqueue: false }).catch(() => null),
        rentLead ? placeSectionAdapters.hudFmrRow(`${tract.stateCode}${tract.countyCode}`).catch(() => null) : null,
      ]);

      // Flood cost first: it is the most specific to the address (a
      // census tract, not a county) and the most surprising. A Connecticut
      // tract too thin to compare reads its old county instead, the figure
      // the Place flood section shows there, and the lead says county-wide.
      if (nfip && nfip.data && nfip.data.premium_p25 && nfip.data.premium_p75) {
        // WHOLE DOLLARS. The NFIP quantile returns a raw premium straight
        // from OpenFEMA, which carries cents — so this could be 1243.5.
        // Two reasons that must not escape: a headline reading
        // "$1,243.5 a year" is simply wrong typography, and both native
        // clients type money_lead.low/high as Int, so a fractional value
        // fails the decode and takes the ENTIRE preview down with it.
        // (The flood section's own premium fields are Double on both
        // platforms and are unaffected.)
        const low = Math.round(nfip.data.premium_p25);
        const high = Math.round(nfip.data.premium_p75);
        const band = `$${low.toLocaleString('en-US')}–$${high.toLocaleString('en-US')}`;
        lead = nfip.scope === 'county'
          ? {
            kind: 'flood_premium',
            headline: `Flood policies across ${nfip.county_name || 'the county'} run ${band} a year`,
            // A county benchmark is usually a capped sample of its
            // policies (coverage 'partial'), and the count says so.
            detail: `From ${nfip.data.coverage === 'partial' ? 'a sample of ' : ''}`
              + `${Number(nfip.data.policy_count).toLocaleString('en-US')} real NFIP policies written across the county `
              + `in the last ${nfip.data.window_months} months; this census tract has too few to compare. `
              + `A benchmark, not a quote. ${nfipPremiumService.OPENFEMA_NOTICE}`,
            low,
            high,
            scope: 'county',
            source: 'FEMA · OpenFEMA NFIP policies',
          }
          : {
            kind: 'flood_premium',
            headline: `Flood policies near here run ${band} a year`,
            detail: `Across ${nfip.data.policy_count} real NFIP policies in this census tract. A benchmark, not a quote. ${nfipPremiumService.OPENFEMA_NOTICE}`,
            low,
            high,
            scope: 'census tract',
            source: 'FEMA · OpenFEMA NFIP policies',
          };
      } else if (fmr && Array.isArray(fmr.fmr_lo) && fmr.fmr_lo[2]) {
        // Every figure in this headline has to come off the HUD row.
        //
        // HUD prices all but ~14 US counties at a SINGLE 2-bedroom number
        // (fmr_hi[2] === fmr_lo[2] in 3,209 of the 3,223 seeded rows), so
        // the old `Math.max(fmr_hi[2], lo * 1.2)` rendered an upper bound
        // HUD never published — under a bare "HUD Fair Market Rents"
        // attribution — for 99.6% of the country, and discarded HUD's
        // real high for four of the counties that do have one.
        //
        // The T1 dashboard section does extend a single figure by 20%,
        // but it says so in the same sentence. The anonymous lead has no
        // room for that clause, so it states the one number instead.
        const lo = Math.round(fmr.fmr_lo[2]);
        const publishedHi = Math.round(Number(fmr.fmr_hi && fmr.fmr_hi[2]) || 0);
        const hasRange = publishedHi > lo;
        const hi = hasRange ? publishedHi : lo;
        lead = {
          kind: 'rent_band',
          headline: hasRange
            ? `A 2-bedroom here rents for about $${lo.toLocaleString('en-US')}–$${hi.toLocaleString('en-US')} a month`
            : `HUD prices a 2-bedroom here at about $${lo.toLocaleString('en-US')} a month`,
          detail: `HUD's FY ${fmr.fiscal_year} fair market rent for ${fmr.county_name}. A county-wide estimate, not this home.`,
          low: lo,
          high: hi,
          scope: 'county',
          source: 'HUD Fair Market Rents',
        };
      }
    }
  } catch (err) {
    console.warn('[public/place] money lead failed:', err.message);
  }
  // Cached even when null, so a tract with no benchmark yet does not
  // re-run the lookup on every anonymous view.
  previewCache.set(key, lead, AREA_TTL_MS);
  return lead;
}

// The free preview for a located US point: the Band-A sections, the aha card
// and the wall. GET /place builds it for a geocoded address; a saved place
// builds it for its stored point (routes/savedPlaces.js), because a saved
// place's label can be a name like "Gym" that geocodes somewhere else.
async function buildPlacePreview(place) {
  const geohash = encodeGeohash6(place.lat, place.lng);

  // 2. The free Band-A snapshot. Flood, the Census teaser, the density
  //    bucket and the money lead are fetched here; the remaining layers
  //    come from placePreviewService. Each degrades on its own, none
  //    persists the preview (caches are location-keyed), none touches ATTOM.
  // ONE tract resolution, shared, lazy. The census teaser and the money
  // lead both need it, and letting each resolve its own doubled the
  // Census geocoder traffic on every anonymous view.
  //
  // Shared as a THUNK rather than an awaited value, for two reasons the
  // first version got wrong: awaiting it up front serialized a round
  // trip ahead of the parallel fan-out below (~300 ms on a cold cell,
  // paid even when both consumers were about to hit their in-memory
  // caches), and passing the resolved value made `null` — "we tried and
  // could not place it" — indistinguishable from "no hint supplied", so
  // both consumers re-resolved and a failing geocoder was hit three
  // times per request instead of once.
  let tractPromise = null;
  const resolveTract = () => {
    if (!tractPromise) tractPromise = geocodeToTractCached(place.lat, place.lng).catch(() => null);
    return tractPromise;
  };
  // While Ballot is on, the election row is Ballot's, from the teaser's
  // in-memory boundary lookup (nothing is written for the point).
  const ballot = await ballotOnForEveryone() ? { lookup: lookupGovernmentsCached } : null;

  // Flood, the Census teaser and the money lead get the same per-section
  // budget as the layers below: FEMA's flood map or the Census geocoder
  // stalling held the whole preview for its 8 s cutoff. Past it a layer is a
  // retryable error (the money lead just stays out), and its lookup keeps
  // running to fill the caches for the next look.
  const budgetMs = placePreviewService.sectionBudgetMs();
  // The area's price index (the money card's curve): one small state file the
  // index service holds in memory, answering null rather than waiting.
  const trendFileP = lookupMoney.trendFile(place.state);
  // The money card's county, on the same budget as everything else.
  const tractInTime = withinBudget(resolveTract(), budgetMs).catch(() => null);
  const [floodSettled, areaSettled, bucketSettled, moneySettled, remoteSettled, foundingSettled, trendSettled] = await Promise.allSettled([
    withinBudget(fetchFloodCached(place.lat, place.lng), budgetMs),
    withinBudget(fetchCensusTeaserCached(place.lat, place.lng, resolveTract), budgetMs),
    getDensityBucket(geohash),
    withinBudget(fetchMoneyLeadCached(place.lat, place.lng, resolveTract), budgetMs),
    // The rest of Band A (today / seismic / wildfire / health / rent /
    // civic), each on its own time budget — a slow provider degrades
    // only its own section (placePreviewService).
    placePreviewService.composePreviewSections({
      lat: place.lat, lng: place.lng, city: place.city, state: place.state, resolveTract, ballot,
    }),
    // Are Founding Neighbor slots genuinely open in this cell? A boolean,
    // never a count — it only chooses the density card's invitation line.
    foundingSlotsOpen(geohash),
    trendFileP,
  ]);

  const flood = floodSettled.status === 'fulfilled' ? floodSettled.value : null;
  const area = areaSettled.status === 'fulfilled' ? areaSettled.value : null;
  const bucket = bucketSettled.status === 'fulfilled' ? bucketSettled.value.bucket : 'none';
  const money = moneySettled.status === 'fulfilled' ? moneySettled.value : null;
  const remote = remoteSettled.status === 'fulfilled' ? remoteSettled.value : [];
  const foundingOpen = foundingSettled.status === 'fulfilled' ? Boolean(foundingSettled.value) : true;
  // A rejection is a lookup that failed or ran past its budget: retryable, not "not available here".
  const late = [
    ...(floodSettled.status === 'rejected' ? ['flood'] : []),
    ...(areaSettled.status === 'rejected' ? ['census_context'] : []),
  ];

  const allSections = placePreviewService.assemblePreviewSections({ remote, flood, area, bucket, foundingOpen, late });
  const point = { lat: place.lat, lng: place.lng };
  // The stand-out card reads every section; the list a client draws, the
  // glance, the could-not-check line and the order come from the same list.
  const aha = placePreviewService.pickAha(allSections, point);
  const shaped = placePreviewService.shapeLookup(allSections, point);

  // The money card: area figures already in hand (the Census teaser, the
  // index file), and the county the radon layer names.
  const tract = await tractInTime;
  const radon = allSections.find((env) => env && env.id === 'lead_radon');
  const moneyCard = lookupMoney.buildMoney({
    area,
    file: trendSettled.status === 'fulfilled' ? trendSettled.value : null,
    countyFips: tract && tract.stateCode && tract.countyCode ? `${tract.stateCode}${tract.countyCode}` : null,
    zip: place.zipcode || null,
    countyName: (radon && radon.data && radon.data.county_name) || null,
  });
  // The dollar card the store apps draw: the area's home value, else the flood
  // premium, else nothing.
  const moneyLead = lookupMoney.homeValueLead(moneyCard) || money;

  const floodSection = flood && flood.flood_zone
    ? {
        status: 'ready',
        zone: flood.flood_zone,
        description: flood.flood_zone_description || null,
        source: 'FEMA National Flood Hazard Layer',
      }
    : { status: 'unavailable', source: 'FEMA National Flood Hazard Layer' };

  const areaSection = area && (area.median_year_built != null || area.median_home_value != null)
    ? {
        status: 'ready',
        median_year_built: area.median_year_built,
        median_home_value: area.median_home_value,
        note: 'Area-level, not your home',
        source: 'U.S. Census · American Community Survey',
      }
    : {
        status: 'unavailable',
        note: 'Area-level, not your home',
        source: 'U.S. Census · American Community Survey',
      };

  // Density always resolves (a bucket, even 'none'); it never gates ready.
  const densitySection = {
    status: 'ready',
    bucket,                       // enum only — NEVER a count
    label: placePreviewService.previewDensityLabel(bucket, foundingOpen),
    source: 'Verified homes on Pantopus',
  };

  const ready = floodSection.status === 'ready' && areaSection.status === 'ready';

  return {
    status: ready ? 'ready' : 'partial',
    tier: 'preview',
    region: 'US',
    place: {
      address: place.line,
      city: place.city,
      state: place.state,
      zipcode: place.zipcode,
    },
    // The lead: a dollar figure when one is genuinely available for
    // this address, else null and the tiles carry the page as before.
    money_lead: moneyLead,
    ...(moneyCard ? { money: moneyCard } : {}),
    // The flood cost band whenever the benchmark is held, whatever the dollar
    // card is: in a high-risk zone it must not vanish behind the home value.
    // New clients draw it first in Risk; the store apps never read it.
    flood_cost: money && money.kind === 'flood_premium' ? money : null,
    free: {
      flood: floodSection,
      density: densitySection,
      area: areaSection,
    },
    aha,
    sections: shaped.sections,
    glance: shaped.glance,
    not_checked: shaped.not_checked,
    // The Ask row only where the reading can be opened (its switch, the assistant's, a model key).
    layout: lookupReading.enabled()
      ? shaped.layout
      : { ...shaped.layout, order: shaped.layout.order.filter((block) => block !== 'ask') },
    locked: LOCKED_SECTIONS,
    disclaimer: 'A free, one-time look at what\'s public. Claim this address to save it and get it every morning.',
  };
}

// The teaser's boundary lookup, kept in the preview's in-memory cache like
// the flood and Census facts beside it: a fact about a point of land, keyed
// by the point (~5 m), never by the address typed, held 24 h on this instance
// only. It keeps the time it was made so the card never looks fresher. The
// teaser and the preview's election row ask at once and share one call.
const governmentsInFlight = new Map();

async function lookupGovernmentsCached(lat, lng, options) {
  const key = `ballot-governments:${encodeGeohash(lat, lng, 9)}`;
  const cached = previewCache.get(key);
  if (cached) return cached;
  let call = governmentsInFlight.get(key);
  if (!call) {
    call = (async () => {
      const result = await ballotGovernments.governmentsForPoint(lat, lng, options);
      if (!result) return { result: null, lookedUpAt: null };
      const entry = { result, lookedUpAt: new Date().toISOString() };
      previewCache.set(key, entry, AREA_TTL_MS);
      return entry;
    })().finally(() => governmentsInFlight.delete(key));
    governmentsInFlight.set(key, call);
  }
  return call;
}

// Ballot in a preview follows the flag's GLOBAL switch only: a preview reads
// the same for everyone who asks about a point. Any failure reads as off.
async function ballotOnForEveryone() {
  try {
    const flag = await featureFlagService.getFlag('ballot_p0');
    return Boolean(flag && flag.enabled_globally);
  } catch (err) {
    console.warn('[public/place] ballot flag read failed:', err.message);
    return false;
  }
}

// Ballot P0 teaser (docs/ballot-implementation-plan-2026-09-24.md §5.3).
// Anonymous, so it follows the flag's GLOBAL switch only. Coordinates only;
// its geocoder call is live and writes nothing. Degrades to null on the
// preview's per-section time budget. `undefined` = flag off (key omitted).
async function ballotTeaserFor(place) {
  try {
    if (!await ballotOnForEveryone()) return undefined;
    const budgetMs = placePreviewService.sectionBudgetMs();
    const [teaser] = await placePreviewService.withBudget(
      // The lookup stops before the budget does, so no upstream call runs on
      // after the response (the election row shares it, on the same clock).
      async () => [await ballotSummary.teaserForPoint(
        { lat: place.lat, lng: place.lng, state: place.state },
        { timeoutMs: placePreviewService.ballotLookupMs(budgetMs), lookup: lookupGovernmentsCached },
      )],
      budgetMs,
      () => [null],
    );
    return teaser || null;
  } catch (err) {
    console.warn('[public/place] ballot teaser failed:', err.message);
    return null;
  }
}

// The preview a client renders, with the Ballot teaser beside it while
// ballot_p0 is on: a typed address's (GET /place) and a saved address's
// (routes/savedPlaces.js), whose Place tab is this preview.
async function placePreviewWithBallot(place) {
  const [preview, ballotTeaser] = await Promise.all([
    buildPlacePreview(place),
    ballotTeaserFor(place),
  ]);
  return ballotTeaser !== undefined ? { ...preview, ballot_teaser: ballotTeaser } : preview;
}

// A person's own repeat of an address they looked up in the last ten minutes
// doesn't spend their daily lookups: its geocode is still cached here, so it
// costs nothing (going back and forth, the confirmation after sign-up). Kept
// in memory for the geocode's own lifetime under a hash of the caller and the
// address, never a record of who looked up what. Only the caller's OWN lookups
// count, so the allowance can't tell anyone that someone else looked an
// address up.
const ownRecentLookups = new GeoCache(5000);
const ownLookupKey = (req, address) => crypto.createHash('sha256')
  .update(`${placeLookupKey(req)}\n${geoKey(address)}`)
  .digest('hex');

// Which allowance this lookup spends (middleware/rateLimiter.js). A share-card
// render is marked by the web's own server (app/api/og/place), trusted only
// with the edge secret (req.viaWebEdge); the web strips the marker from
// visitors' requests.
function classifyPlaceLookup(req, _res, next) {
  const address = typeof req.query.address === 'string' ? req.query.address.trim() : '';
  const shareCard = req.viaWebEdge === true && req.get('x-pantopus-share-card') === '1';
  const ownRepeat = Boolean(address) && ownRecentLookups.get(ownLookupKey(req, address)) === true;
  req.placeLookup = { shareCard, free: shareCard || ownRepeat };
  next();
}

router.get('/place', optionalAuth, classifyPlaceLookup, placeLookupLimiter, shareCardRenderLimiter, async (req, res) => {
  // A counted lookup that cost nothing goes back to the caller.
  const refund = () => {
    if (!req.placeLookup.free) placeLookupLimiter.refund(req);
  };
  try {
    // Same reason as /unlisted: a 200 with an ETag and no Cache-Control is
    // storable, and the cache key is the full URL — which on this route
    // carries the address someone typed, into their own disk cache.
    res.set('Cache-Control', 'no-store');

    const rawAddress = typeof req.query.address === 'string' ? req.query.address.trim() : '';
    if (!rawAddress) {
      refund();
      return res.status(400).json({ error: 'An address query parameter is required.' });
    }
    if (rawAddress.length > 200) {
      refund();
      return res.status(400).json({ error: 'That address is too long.' });
    }

    // 1. Geocode (services/geo, US-only).
    //
    // BRANCH ON THE REASON. `geocodeUsAddress` fails four ways and only
    // one of them means "not in the United States" — the contract this
    // file documents at the helper itself. /api/public/unlisted and
    // /api/scout were both split; this route, the highest-traffic
    // anonymous surface in the product, was left collapsing them, so a
    // geocoder outage still tells every US visitor at once that the
    // product is not for them.
    const place = await geocodeUsAddress(rawAddress, { signedOut: !req.user });
    if (!place.ok) {
      // Nothing went to Mapbox: the hourly budget for everyone signed out is spent.
      if (place.reason === 'busy') {
        refund();
        return signedOutBudget.refuse(res, 'Address lookups are busy right now. Please try again in a few minutes.');
      }
      // A lookup outage is not "we could not find that address": answer it as
      // a failed read so every client offers Try again instead of blaming the input.
      if (place.reason === 'lookup_failed') {
        refund();
        return res.status(503).json({ error: 'We couldn\u2019t look up that address right now. Please try again.' });
      }
      // "Could not place" and "outside the US" still count: Mapbox answered,
      // and charged for it.
      const unplaceable = place.reason !== 'outside_us';
      return res.json({
        status: unplaceable ? 'could_not_place' : 'unsupported_region',
        tier: 'preview',
        region: unplaceable ? null : null,
        message: unplaceable
          ? 'We could not find that address — try adding the city and state'
          : 'Home features are U.S.-only for now',
      });
    }

    if (!req.placeLookup.shareCard) ownRecentLookups.set(ownLookupKey(req, rawAddress), true, GEO_TTL_MS);
    const preview = await placePreviewWithBallot(place);
    // The reading's ticket (SPEC 5.1a): issued only by a lookup a visitor made, never for a share-card render.
    const ticket = !req.placeLookup.shareCard && lookupReading.enabled() ? lookupReading.issueTicket(place) : null;
    // When a county's value has to be questioned by, where the state prints a date (the property tax check offers a reminder).
    const taxAppeal = nextAppealDeadline(place.state);
    return res.json({ ...preview, ...(ticket ? { reading_ticket: ticket } : {}), ...(taxAppeal ? { tax_appeal: taxAppeal } : {}) });
  } catch (err) {
    console.error('[public/place] Error:', err.message);
    res.status(500).json({ error: 'Internal server error' });
  }
});

// ============================================================
// GET /api/public/home-record/aerial.jpg?at=<map cell>&item=<survey> — the picture from above
//
// The image a home record's `picture` block names: a federal aerial survey's view of a ~5 m map cell's block, cut
// once and kept in this server's memory (services/homeRecord/aerial.js). The cell is in the query string, which the
// request log leaves out; nothing about it is written anywhere. An image never changes for its cell and survey.
// ============================================================
router.get('/home-record/aerial.jpg', async (req, res) => {
  try {
    const bytes = await homeRecordAerial.image(String(req.query.at || ''), String(req.query.item || ''));
    if (!bytes) return res.status(404).json({ error: 'Not found' });
    res.set('Content-Type', 'image/jpeg');
    res.set('Cache-Control', 'public, max-age=31536000, immutable');
    return res.send(bytes);
  } catch (err) {
    console.warn('[public/home-record/aerial] cut failed:', err.message);
    return res.status(503).json({ error: 'The picture isn’t available right now.' });
  }
});

// ============================================================
// GET /api/public/home-record?address=… — "This home's record" for a looked-up address
//
// The home record page's lookup state (services/homeRecord, ~/pantopus-home-record/SPEC.md): the same address
// parameter, limits and privacy rules as GET /place above, which every client calls first. Its open facts are the
// county record's fixed list (year built, size, lot, rooms, stories: never a value or anything for the owner), the
// area's ratings come from the same location-keyed caches, and the rest of the record is named, closed, never sent.
// A person's own repeat of an address within ten minutes costs no lookup, so opening the record from the lookup is free.
// No database writes about the address, no trail of what was typed.
// ============================================================
router.get('/home-record', optionalAuth, classifyPlaceLookup, placeLookupLimiter, shareCardRenderLimiter, async (req, res) => {
  const refund = () => {
    if (!req.placeLookup.free) placeLookupLimiter.refund(req);
  };
  try {
    res.set('Cache-Control', 'no-store');
    const rawAddress = typeof req.query.address === 'string' ? req.query.address.trim() : '';
    if (!rawAddress) {
      refund();
      return res.status(400).json({ error: 'An address query parameter is required.' });
    }
    if (rawAddress.length > 200) {
      refund();
      return res.status(400).json({ error: 'That address is too long.' });
    }
    const place = await geocodeUsAddress(rawAddress, { signedOut: !req.user });
    if (!place.ok) {
      if (place.reason === 'busy') {
        refund();
        return signedOutBudget.refuse(res, 'Address lookups are busy right now. Please try again in a few minutes.');
      }
      if (place.reason === 'lookup_failed') {
        refund();
        return res.status(503).json({ error: 'We couldn\u2019t look up that address right now. Please try again.' });
      }
      const unplaceable = place.reason !== 'outside_us';
      return res.status(422).json({
        status: unplaceable ? 'could_not_place' : 'unsupported_region',
        error: unplaceable ? 'We could not find that address \u2014 try adding the city and state' : 'Home features are U.S.-only for now',
      });
    }
    if (!req.placeLookup.shareCard) ownRecentLookups.set(ownLookupKey(req, rawAddress), true, GEO_TTL_MS);
    // Signed in, the public half opens (`buyer`, SPEC section 8), or the person's own Home's record at its own address;
    // signed out, the `lookup` state.
    return res.json(await homeRecordService.forLookup(place, { flood: fetchFloodCached, userId: req.user?.id || null }));
  } catch (err) {
    console.error('[public/home-record] Error:', err.message);
    return res.status(500).json({ error: 'Internal server error' });
  }
});

// ============================================================
// ── GET /api/public/unlisted?address=… (Wave 4) ─────────────
//
// "Type your address to get it off the internet", for someone with no
// account. The inversion that makes it convert: you hand over an address
// in order to make it LESS visible.
//
// It persists NOTHING, and — unlike every other route in this file — it
// sends NOTHING. The address is resolved to a state locally, by
// `utils/usState`, because the panel above the input on the web page
// tells the reader "we do not send it anywhere else" and that has to be
// literally true. It used to geocode through Mapbox, which put the typed
// address into a third-party query string on a page whose readers are
// disproportionately hiding from a specific person.
//
// Dropping the geocode also removes the timing side-channel the shared
// preview cache created (a repeat lookup of the same string returned in
// ~2 ms instead of ~200 ms, which let anyone probe whether an address
// had recently been looked up).
//
// The answer is identical for everyone in a state, so a state is all it
// ever needed. Looking someone up on a people-search site would disclose
// their address to the exact company they are trying to leave, so we do
// not do that either, and the payload says so in `method_note`.
router.get('/unlisted', async (req, res) => {
  try {
    // NOT CACHEABLE — this is about the reader's own disk, not ours.
    //
    // Express sends a 200 JSON body with an ETag and no Cache-Control,
    // which is storable, so the browser disk cache (and OkHttp's Cache,
    // and iOS's URLCache) writes an entry KEYED ON THE FULL URL — which
    // on this route contains the address someone typed. "We do not save
    // this address" is then false in the one place that matters most for
    // a reader whose threat model is a person with physical access to
    // their device.
    //
    // Nothing is lost: the URL is per-address while the answer is
    // per-state, so the hit rate was already ~0. The real fix is moving
    // this to POST with the address in the body, which also takes it out
    // of the edge access log this header cannot reach — that is a
    // three-client change and belongs in its own wave.
    res.set('Cache-Control', 'no-store');

    const rawAddress = typeof req.query.address === 'string' ? req.query.address.trim() : '';
    if (!rawAddress) {
      return res.status(400).json({ error: 'An address query parameter is required.' });
    }
    if (rawAddress.length > 200) {
      return res.status(400).json({ error: 'That address is too long.' });
    }

    const state = resolveUsState(rawAddress);

    // "We could not place that" and "you are not in the United States"
    // are DIFFERENT ANSWERS and must never be collapsed. The old handler
    // returned the geographic denial for every failure, so an address
    // the geocoder simply could not parse told someone standing in
    // Portland that the product had nothing for them.
    //
    // Everything except the state program is national, and none of it
    // needed the address at all — so an unresolved state still gets the
    // whole verified removal list, with `state_program: null`, which the
    // clients already render as "we have not confirmed one for your
    // state" rather than "your state has none".
    //
    // A genuinely non-US address also lands here now, since the local
    // resolver has no opinion about London. That is the right trade:
    // showing a US removal list to someone abroad wastes their time,
    // whereas the old behaviour told someone standing in Portland the
    // product was not for them. The client copy carries the US scope so
    // the non-US reader is not misled either.
    if (!state) {
      return res.json({
        status: 'could_not_place',
        tier: 'preview',
        message: 'We could not tell which state that is',
        place: { city: null, state: null },
        unlisted: unlistedService.getExposureProfile(null),
        disclaimer: 'We did not save this address. Add the state — "Portland, OR" — and the state program appears too.',
      });
    }

    const profile = unlistedService.getExposureProfile(state);
    return res.json({
      status: 'ready',
      tier: 'preview',
      // No city: resolving one would mean a third-party lookup, and the
      // page promises there isn't one.
      place: { city: null, state },
      unlisted: profile,
      disclaimer: 'We did not save this address. Claim it to keep track of which removals you have sent.',
    });
  } catch (err) {
    console.error('[public/unlisted] Error:', err.message);
    return res.status(500).json({ error: 'Internal server error' });
  }
});

// GET /api/public/residency-letters/:code — third-party letter check
//
// Anyone holding a residency letter can confirm it is genuine and not
// revoked. Returns exactly what is printed on the paper — never more.
// The mount-level previewLimiter (60/min/IP) plus the ~78-bit letter
// code keep enumeration impractical. Unknown/malformed codes are a
// uniform { valid: false } (no existence oracle).
// ============================================================
router.get('/residency-letters/:code', async (req, res) => {
  try {
    const residencyLetterService = require('../services/residencyLetterService');
    const result = await residencyLetterService.verifyByCode(req.params.code);
    return res.json(result);
  } catch (err) {
    console.error('[public/residency-letters] Error:', err.message);
    return res.status(500).json({ error: 'Verification failed. Try again.' });
  }
});

// ── POST /api/public/place/reading ───────────────────────────
// The lookup's reading (LOOKUPORDER SPEC 5.1): "Ask Pantopus: what does this
// mean for me?" for someone signed out. One model call over the facts the page
// already shows; no tools, no memory, no conversation.
//
//   - With the lookup's `reading_ticket` (signed, 60 minutes, nothing stored): a
//     valid one is enough, whoever's network the request comes from. Without
//     one, only for an address this caller looked up in the last ten minutes.
//     Either way the reading never asks the geocoder anything. Otherwise 409,
//     and the client says it couldn't read the page.
//   - The model is given the page's facts and the city and state
//     (services/ai/lookupReading.js), never the address, the street, the ZIP,
//     the coordinates, the map cell or anything about the visitor.
//   - Kept in the preview's in-memory cache for 24 hours under the map cell and
//     a hash of the facts. The only thing written is one AIRequestLog row per
//     model call: no user, endpoint lookup_reading, tokens, latency, status.
//   - AI_LOOKUP_READING=off, AI_ASSISTANT=off or no model key: 404. Past
//     AI_LOOKUP_DAILY_READINGS model calls since midnight UTC: 429. A refusal,
//     a timeout or an answer that fails its checks: 502. The client hides the
//     row on any of them; a half reading is never shown.
const READING_TTL_MS = 24 * 60 * 60 * 1000;
const READING_TIMEOUT_MS = 25_000;
const READING_MAX_TOKENS = 4096;
const readingsInFlight = new Map();

async function makeReading(input, placing) {
  // Required here, not at the top: the model layer is only loaded once someone asks for a reading.
  const { getAnthropicClient, DRAFT_MODEL, resolveEffort } = require('../config/anthropic');
  const { complete, AIRefusalError, isTimeoutError } = require('../services/ai/llm');
  const prompts = require('../services/ai/prompts');
  const { logRequest } = require('../services/ai/agentService');
  const client = getAnthropicClient();
  if (!client) return { status: 404 };
  const started = Date.now();
  const log = (fields) => logRequest({
    userId: null, endpoint: lookupReading.ENDPOINT, model: DRAFT_MODEL, promptVersion: prompts.VERSIONS.lookupReading,
    latencyMs: Date.now() - started, ...fields,
  });
  lookupReading.countCall();
  try {
    const response = await complete({
      client,
      model: DRAFT_MODEL,
      system: prompts.LOOKUP_READING_SYSTEM,
      messages: [{ role: 'user', content: lookupReading.userContent(input) }],
      schema: lookupReading.readingClaudeSchema,
      effort: resolveEffort(process.env.ANTHROPIC_DRAFT_EFFORT, 'low'),
      maxTokens: READING_MAX_TOKENS,
      timeoutMs: READING_TIMEOUT_MS,
    });
    let answer = null;
    try {
      answer = JSON.parse(response.text);
    } catch {
      answer = null;
    }
    const { reading, reason } = lookupReading.checkReading(answer, { input, placing });
    await log({
      status: reading ? 'ok' : 'schema_error', schemaValid: Boolean(reading),
      inputTokens: response.inputTokens, outputTokens: response.outputTokens, errorMessage: reason,
    });
    return reading ? { status: 200, reading } : { status: 502 };
  } catch (err) {
    const refused = err instanceof AIRefusalError;
    await log({ status: refused ? 'refusal' : isTimeoutError(err) ? 'timeout' : 'error', errorMessage: err.message });
    if (!refused) console.warn('[public/place/reading] model call failed:', err.message);
    return { status: 502 };
  }
}

router.post('/place/reading', optionalAuth, express.json({ limit: '4kb' }), async (req, res) => {
  res.set('Cache-Control', 'no-store');
  try {
    if (!lookupReading.enabled()) return res.status(404).json({ error: 'NOT_AVAILABLE' });
    const address = typeof req.body?.address === 'string' ? req.body.address.trim() : '';
    if (!address || address.length > 200) return res.status(400).json({ error: 'An address is required.' });

    // A valid ticket from the lookup's answer is enough (SPEC 5.1a): the preview is built for its place, with no
    // geocoder call and no dependence on this caller's address. Without one (the phone builds before their Ask
    // PRs), the address must be one this caller looked up in the last ten minutes, as before.
    let place = lookupReading.readTicket(req.body?.ticket);
    if (!place) {
      const cached = previewCache.get(geoKey(address));
      if (ownRecentLookups.get(ownLookupKey(req, address)) !== true || !cached || !cached.ok) {
        return res.status(409).json({ error: 'LOOK_UP_FIRST' });
      }
      place = cached;
    }

    const preview = await buildPlacePreview(place);
    const input = lookupReading.readingInput(preview);
    const placing = lookupReading.placingWords({ typed: address, place });
    // A record that happens to carry the street or the ZIP in its own words is not sent anywhere.
    if (lookupReading.mentionsPlace(JSON.stringify(input), placing)) {
      console.warn('[public/place/reading] facts name the place; not sent');
      return res.status(502).json({ error: 'NO_READING' });
    }

    const digest = crypto.createHash('sha256').update(JSON.stringify(input)).digest('hex');
    const key = `reading:${encodeGeohash6(place.lat, place.lng)}:${digest}`;
    const kept = previewCache.get(key);
    if (kept) return res.json({ reading: kept });

    let call = readingsInFlight.get(key);
    if (!call) {
      if (await lookupReading.overDailyCap()) return res.status(429).json({ error: 'AI_BUDGET' });
      call = makeReading(input, placing).finally(() => readingsInFlight.delete(key));
      readingsInFlight.set(key, call);
    }
    const result = await call;
    if (result.status !== 200) return res.status(result.status).json({ error: result.status === 404 ? 'NOT_AVAILABLE' : 'NO_READING' });
    previewCache.set(key, result.reading, READING_TTL_MS);
    return res.json({ reading: result.reading });
  } catch (err) {
    console.error('[public/place/reading] Error:', err.message);
    return res.status(502).json({ error: 'NO_READING' });
  }
});

const CARD_KINDS = new Set(require('../services/cardSheet').KINDS.map((row) => row.kind));
// ── POST /api/public/funnel-events ──────────────────────────
// Client-side funnel beacons for the anonymous stretch of the wedge
// ladder. Whitelisted event types only (server-owned events like
// t1_account_created are recorded by their own routes and cannot be
// spoofed here). Rides the /api/public previewLimiter. Always 204 —
// a beacon must never surface an error to the funnel UI.
router.post('/funnel-events', express.json({ limit: '2kb' }), (req, res) => {
  const eventType = typeof req.body?.event_type === 'string' ? req.body.event_type : '';
  if (eventType === 'card_door_viewed' && req.body?.meta?.page === 'search') {
    // An occasion someone looked for and there is no card of its own for: one of our own list (services/cardSheet), and
    // never the words or the visitor's id, whatever was sent.
    const { wanted } = req.body.meta;
    recordFunnelEvent(eventType, { meta: { page: 'search', wanted: CARD_KINDS.has(wanted) ? wanted : 'other' } });
  } else if (CLIENT_POSTABLE_EVENT_TYPES.includes(eventType)) {
    recordFunnelEvent(eventType, {
      anonId: typeof req.body?.anon_id === 'string' ? req.body.anon_id : null,
      meta:
        req.body?.meta && typeof req.body.meta === 'object' && !Array.isArray(req.body.meta)
          ? req.body.meta
          : {},
    });
  }
  return res.status(204).end();
});

// ============================================================
// GET /api/public/residency-claims/:code — third-party claim check
//
// The claim sibling of the letter check above, with two differences:
// the status is LIVE (active only while the claim is unrevoked,
// unexpired, and the issuer still holds verified occupancy), and every
// view is logged for the issuer's audit trail. Same protections: the
// mount-level previewLimiter plus the ~78-bit code keep enumeration
// impractical, and unknown/malformed codes are a uniform
// { valid: false } (no existence oracle).
// ============================================================
router.get('/residency-claims/:code', async (req, res) => {
  try {
    const residencyClaimService = require('../services/residencyClaimService');
    const result = await residencyClaimService.verifyClaimByCode(req.params.code, {
      userAgent: req.headers['user-agent'],
    });
    return res.json(result);
  } catch (err) {
    console.error('[public/residency-claims] Error:', err.message);
    return res.status(500).json({ error: 'Verification failed. Try again.' });
  }
});

// ============================================================
// GET /api/public/fridge-cards/:code — the household's 911-ready card
//
// Whoever holds the link (babysitter, house-sitter, the QR by the
// door) sees the frozen card while it is active. A revoked card shows
// its status and NO content — this is health-adjacent data, so
// revocation actually pulls it. Same protections as the other code
// surfaces: previewLimiter + ~78-bit codes, uniform { valid: false }
// on unknown codes.
// ============================================================
router.get('/fridge-cards/:code', async (req, res) => {
  // Without this the holder's browser keeps the medical details on disk, and a revoked card would not be pulled
  // from it.
  res.set('Cache-Control', 'no-store');
  try {
    const fridgeCardService = require('../services/fridgeCardService');
    const result = await fridgeCardService.getCardByCode(req.params.code);
    return res.json(result);
  } catch (err) {
    console.error('[public/fridge-cards] Error:', err.message);
    return res.status(500).json({ error: 'Could not load the card. Try again.' });
  }
});

// ============================================================
// POST /api/public/block-invites/opt-out/:code — the recipient's
// permanent kill switch for Block Founders postcard invites, printed
// on every card. Idempotent; unknown codes return a uniform
// { done: false } (no oracle). POST — the web page confirms with a
// button, so a link prefetcher can never opt someone out.
// ============================================================
router.post('/block-invites/opt-out/:code', async (req, res) => {
  try {
    const blockFoundersService = require('../services/blockFoundersService');
    const result = await blockFoundersService.redeemOptOut(req.params.code);
    return res.json(result);
  } catch (err) {
    console.error('[public/block-invites] Error:', err.message);
    return res.status(500).json({ error: 'Could not process the request. Try again.' });
  }
});

// ============================================================
// GET /api/public/businesses/find?q=&city=&state= — signed-out
// preview search over the public business catalog & registries
// (Track G2: /businesses hero + homepage Business door).
//
// Strict signed-out privacy contract:
//   - Reuses services/businessClaim/find.js (which excludes
//     private_people / individual credentials from name search).
//   - Rejects pure phone-number queries so personal phones can
//     never be reverse-searched without signing in.
//   - Strips every phone, street address, website domain, and
//     proof detail from the response: returns only business name,
//     category, city/state/zip, official badge labels/status/date,
//     claimed state (and published username when live), and a
//     safe claim handoff candidate id.
// ============================================================
const publicBizFindMinuteLimiter = rateLimit({
  windowMs: 60_000,
  limit: 30,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  keyGenerator: (req) => `pub-biz-find-m:${clientIpKey(req)}`,
  message: { error: 'Too many searches. Wait a moment and try again.', code: 'rate_limited' },
});
const publicBizFindHourLimiter = rateLimit({
  windowMs: 60 * 60_000,
  limit: 200,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  keyGenerator: (req) => `pub-biz-find-h:${clientIpKey(req)}`,
  message: { error: 'Hourly search limit reached. Sign in to keep searching.', code: 'rate_limited' },
});

const CAT_ID_RE = /^cat:biz_[a-z0-9]{1,40}$/;
const PROOF_LABEL = {
  registry_phone: 'Phone on record',
  listing_phone: 'Business phone',
  domain_email: 'Domain email',
  dns_txt: 'Website DNS / meta tag',
  mail_code: 'Commercial postcard',
  document: 'Official document',
};

function sanitizePublicBusinessCandidate(r, claimedUsernames) {
  const catId = CAT_ID_RE.test(String(r.candidate_id || ''))
    ? r.candidate_id
    : (Array.isArray(r.also) ? r.also.find((a) => CAT_ID_RE.test(String(a?.candidate_id || '')))?.candidate_id || null : null);
  const badges = [];
  if (r.source_label) {
    badges.push({
      label: r.source_label,
      status: r.status || null,
      checked_on: r.checked_on || null,
    });
  }
  for (const extra of Array.isArray(r.also) ? r.also : []) {
    if (!extra?.source_label || extra.source_label === 'Business listing') continue;
    if (!badges.some((b) => b.label === extra.source_label)) {
      badges.push({ label: extra.source_label, status: null, checked_on: null });
    }
  }
  const proofMethods = [...new Set(
    (Array.isArray(r.available_proofs) ? r.available_proofs : [])
      .map((p) => PROOF_LABEL[p?.method])
      .filter(Boolean),
  )];
  return {
    candidate_id: r.candidate_id,
    claim_candidate_id: catId,
    name: r.name,
    category: r.category || null,
    kind: r.kind || null,
    city: r.city || null,
    state: r.state || null,
    zipcode: r.zipcode || null,
    already_claimed: Boolean(r.already_claimed),
    claimed_username: (catId && claimedUsernames.get(catId)) || null,
    badges: badges.slice(0, 4),
    has_website: Boolean(r.website_domain),
    proof_methods: proofMethods,
  };
}

async function publishedUsernamesForCatalogIds(catIds) {
  const out = new Map();
  const ids = [...new Set(catIds.filter((id) => CAT_ID_RE.test(String(id || ''))).map((id) => id.slice(4)))];
  if (!ids.length) return out;
  try {
    const { data: profiles } = await supabaseAdmin
      .from('BusinessProfile')
      .select('business_user_id, attributes')
      .eq('is_published', true)
      .in('attributes->catalog_ids->>pantopus_id', ids)
      .limit(20);
    if (!profiles?.length) return out;
    const userIds = profiles.map((p) => p.business_user_id).filter(Boolean);
    const { data: users } = await supabaseAdmin
      .from('User')
      .select('id, username')
      .in('id', userIds)
      .limit(20);
    const byId = new Map((users || []).map((u) => [u.id, u.username]));
    for (const p of profiles) {
      const pid = p.attributes?.catalog_ids?.pantopus_id;
      const uname = byId.get(p.business_user_id);
      if (pid && uname) out.set(`cat:${pid}`, uname);
    }
  } catch (err) {
    console.warn('[public/businesses/find] username lookup skipped:', err.message);
  }
  return out;
}

router.get('/businesses/find', publicBizFindMinuteLimiter, publicBizFindHourLimiter, async (req, res) => {
  res.set('X-Robots-Tag', 'noindex, nofollow');
  res.set('Cache-Control', 'private, max-age=60');
  try {
    const on = await featureFlagService.isFeatureEnabled('business_claim', null);
    if (!on) return res.status(404).json({ error: 'Not found' });

    const businessClaimFind = require('../services/businessClaim/find');
    const q = String(req.query?.q || '').trim().slice(0, 100);
    const city = String(req.query?.city || '').trim().slice(0, 80);
    const state = /^[A-Za-z]{2}$/.test(String(req.query?.state || '').trim())
      ? String(req.query.state).trim().toUpperCase()
      : '';

    const parsed = businessClaimFind.readQuery(q);
    // Block anonymous reverse phone lookup so personal phones can never be probed signed out. Read from the digits
    // alone: the records search ignores how a number is spaced, so this does too.
    const phoneOnly = !/\p{L}/u.test(q) && Boolean(require('../utils/businessTieRule').normalizePhone(q));
    if (phoneOnly || (parsed.phone && !parsed.isName)) {
      return res.json({
        results: [],
        phone_requires_signin: true,
        sources: { records: 'ok', catalog: 'ok', map: 'ok' },
      });
    }
    if (!parsed.isName && !parsed.number) {
      return res.json({
        results: [],
        phone_requires_signin: false,
        sources: { records: 'ok', catalog: 'ok', map: 'ok' },
      });
    }

    const found = await businessClaimFind.find({
      q,
      city: city || undefined,
      state: state || undefined,
      individuals: false,
    });
    const raw = (found.results || []).slice(0, 6);
    // Nothing found while the catalog or the public records couldn't answer isn't "no match": the page would tell an
    // owner to list a business that is already here.
    if (!raw.length && (found.sources?.catalog === 'unavailable' || found.sources?.records === 'unavailable')) {
      res.set('Cache-Control', 'no-store');
      return res.status(503).json({ error: 'Could not search businesses right now. Try again.', code: 'SEARCH_UNAVAILABLE' });
    }
    const claimedCatIds = raw
      .filter((r) => r.already_claimed)
      .map((r) => (CAT_ID_RE.test(String(r.candidate_id || ''))
        ? r.candidate_id
        : (r.also || []).find((a) => CAT_ID_RE.test(String(a?.candidate_id || '')))?.candidate_id))
      .filter(Boolean);
    const claimedUsernames = await publishedUsernamesForCatalogIds(claimedCatIds);

    return res.json({
      results: raw.map((r) => sanitizePublicBusinessCandidate(r, claimedUsernames)),
      phone_requires_signin: false,
      sources: found.sources,
    });
  } catch (err) {
    console.error('[public/businesses/find] Error:', err.message);
    return res.status(500).json({ error: 'Could not search businesses right now. Try again.' });
  }
});

module.exports = router;
// Shared with Scout (routes/scout.js): one geocoder, one cache, one set of
// US-bounds rules. A second copy would drift and double the Mapbox spend.
module.exports.geocodeUsAddress = geocodeUsAddress;
// A saved address's preview (routes/savedPlaces.js) is the same preview.
module.exports.placePreviewWithBallot = placePreviewWithBallot;
// A Home's record page (routes/homeRecordPage.js) reads flood from the lookup's own cache.
module.exports.fetchFloodCached = fetchFloodCached;
// Test-only hook: reset the in-memory preview caches between cases, and the
// daily lookup allowances, which are per process like them.
module.exports.__clearPreviewCaches = () => {
  previewCache.clear();
  ownRecentLookups.clear();
  placeLookupLimiter.resetAll();
};
