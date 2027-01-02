/**
 * Business Public Page Routes
 *
 * Public-facing business profile at /api/b/:username.
 * No auth required — this is the SEO-friendly public business page.
 *
 * Mount at: app.use('/api/b', require('./routes/businessPublicPage'));
 *
 * Endpoints:
 *   GET  /sitemap             — Published business paths + custom page slugs for sitemap.xml
 *   GET  /:username           — Full public business profile + trust signals
 *   GET  /:username/catalog/items — More of a catalog too long for the page
 *   GET  /:username/:slug     — Published custom page by slug + trust signals
 */

const express = require('express');
const rateLimit = require('express-rate-limit');
const router = express.Router();
const supabaseAdmin = require('../config/supabaseAdmin');
const logger = require('../utils/logger');
const businessReviews = require('../services/businessReviews');
const optionalAuth = require('../middleware/optionalAuth');
const { clientIpKey } = require('../utils/clientIpKey');
const { readerKeyOf } = require('../utils/readerKey');
const { publicServiceArea } = require('../utils/publicServiceArea');
const { trustFor } = require('../services/businessClaim/trust');
const { withoutServerKeys } = require('../services/businessClaim/attributes');
const { PUBLIC_LOCATION_COLUMNS, toPublicBusinessLocation } = require('../services/businessAddressService');
const { canAskQuote, withAskQuote } = require('../services/quotes/askForQuote');
const { attachBooking, attachWays } = require('../services/scheduling/serviceBooking');
const { publicHours } = require('../services/scheduling/businessHours');
const storefrontPage = require('../services/businessCommerce/storefront');
const { pageExtras } = require('../services/businessCommerce/pageExtras');

const PAGE_ITEM_COLUMNS = 'id, name, description, kind, price_cents, price_max_cents, price_unit, duration_minutes, currency, image_url, image_file_id, is_featured, tags';
const { businessCardExtras } = require('../services/businessMap/live');

const SITEMAP_LIMIT = 45000;
// The Data API answers 1,000 rows at most, whatever the limit asked for.
const SITEMAP_READ = 1000;

const publicPageLimiter = rateLimit({
  windowMs: 60 * 1000,
  limit: 600,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  keyGenerator: (req) => `public-biz:${clientIpKey(req)}`,
  // The web's own server (carrying the edge secret) renders public business pages and the sitemap for visitors
  // and search crawlers; never count server renders against a single IP budget.
  skip: (req) => req.viaWebServer === true,
  message: { error: 'RATE_LIMITED', message: 'Too many requests. Please try again later.' },
});

router.use(publicPageLimiter);

function isSsrRead(req) {
  return req.headers['x-pantopus-ssr'] === '1' || req.viaWebServer === true;
}

/**
 * The page view (fire-and-forget): where the reader came from when the app says (?source=, allowlisted; Wave F),
 * otherwise 'public_page' as before. Never who read it, never a read by the business's own team, never a read the app
 * says isn't a visit (?count_view=0: a map card's content, the owner's dashboard, the editor, a quiet refresh), and
 * once for one visit: the page opened again within half an hour from the same place is the same visit.
 */
function logPageView(req, businessId) {
  if (req.query?.count_view === '0') return;
  const { viewSourceOr } = require('../services/businessInsights/sources');
  const source = viewSourceOr(req.query?.source, 'public_page');
  const viewerId = req.user?.id || null;
  if (require('../services/businessInsights/funnel').sameVisit(readerKeyOf(req), businessId, source)) return;
  (async () => {
    if (viewerId && await require('../services/businessMoney/shared').isBusinessInsider(businessId, viewerId)) return;
    const { error } = await supabaseAdmin.from('BusinessProfileView').insert({ business_user_id: businessId, viewer_user_id: null, source });
    if (error) throw error;
  })().catch(() => {});
}

/** A read that failed isn't "no such business": told that, the web says the page is gone and search engines drop it. */
function unreadPage(res, username, error) {
  logger.error('Public business page unread', { error: error.message, username });
  res.set('Retry-After', '5');
  return res.status(503).json({ error: "This page couldn't be loaded right now. Please try again." });
}


// ============ ROUTES ============

/**
 * GET /sitemap — Published business pages for the web's XML sitemap (cached 15 minutes).
 * Returns only public usernames, published non-default page slugs and updated_at timestamps — never private fields
 * or addresses. Placed before /:username so "sitemap" is never looked up as a username.
 */
router.get('/sitemap', async (req, res) => {
  try {
    // Newest changes first. A profile saved between two reads can come twice, so each is kept once.
    const byId = new Map();
    for (let from = 0; from < SITEMAP_LIMIT; from += SITEMAP_READ) {
      const { data: profiles, error: profErr } = await supabaseAdmin
        .from('BusinessProfile')
        .select('business_user_id, updated_at, created_at')
        .eq('is_published', true)
        .order('updated_at', { ascending: false })
        .order('business_user_id')
        .range(from, from + SITEMAP_READ - 1);
      if (profErr) throw profErr;
      for (const row of profiles || []) if (!byId.has(row.business_user_id)) byId.set(row.business_user_id, row);
      if ((profiles || []).length < SITEMAP_READ) break;
    }
    const rows = [...byId.values()];
    if (!rows.length) {
      res.set('Cache-Control', 'public, max-age=900, stale-while-revalidate=1800');
      return res.json({ businesses: [] });
    }

    const ids = rows.map((r) => r.business_user_id);
    const updatedById = new Map(rows.map((r) => [r.business_user_id, r.updated_at || r.created_at || null]));

    const usersById = new Map();
    const pagesByBiz = new Map();
    // 100 ids a read: more make the request line too long for the database's web front.
    for (let i = 0; i < ids.length; i += 100) {
      const batch = ids.slice(i, i + 100);
      const [{ data: users, error: uErr }, { data: pages, error: pErr }] = await Promise.all([
        supabaseAdmin
          .from('User')
          .select('id, username')
          .in('id', batch)
          .eq('account_type', 'business'),
        supabaseAdmin
          .from('BusinessPage')
          .select('business_user_id, slug, is_default, updated_at')
          .in('business_user_id', batch)
          .gt('published_revision', 0),
      ]);
      if (uErr) throw uErr;
      if (pErr) throw pErr;
      for (const u of users || []) {
        if (u.username && typeof u.username === 'string') usersById.set(u.id, u.username.trim());
      }
      for (const p of pages || []) {
        if (p.is_default || !p.slug) continue;
        if (!pagesByBiz.has(p.business_user_id)) pagesByBiz.set(p.business_user_id, []);
        pagesByBiz.get(p.business_user_id).push({
          slug: p.slug,
          updated_at: p.updated_at || updatedById.get(p.business_user_id) || null,
        });
      }
    }

    const businesses = [];
    for (const id of ids) {
      const username = usersById.get(id);
      if (!username) continue;
      businesses.push({
        username,
        updated_at: updatedById.get(id) || null,
        pages: pagesByBiz.get(id) || [],
      });
    }

    res.set('Cache-Control', 'public, max-age=900, stale-while-revalidate=1800');
    return res.json({ businesses });
  } catch (err) {
    logger.error('Public business sitemap error', { error: err.message });
    return res.status(500).json({ error: 'Failed to load public business sitemap' });
  }
});

/**
 * GET /:username/catalog/items?offset= — more of a long catalog: the page itself carries the first 300 items and
 * `catalog_total`. The same items, drawn the same way, 100 at a time. `?ids=` (up to 40, with commas) answers only those
 * items: what a bag holds that the page's first 300 don't show.
 */
const MORE_ITEMS = 100;
// As many different things as a bag holds (businessCommerce/pricing.js).
const MOST_ASKED = 40;
const ITEM_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
router.get('/:username/catalog/items', optionalAuth, async (req, res) => {
  try {
    const { username } = req.params;
    const offset = Math.min(Math.max(Number.parseInt(req.query.offset, 10) || 0, 0), 100000);
    const asked = req.query.ids === undefined ? null : [...new Set(String(req.query.ids).split(','))].filter((id) => ITEM_ID.test(id)).slice(0, MOST_ASKED);
    const { data: bizUser, error: userErr } = await supabaseAdmin.from('User').select('id')
      .eq('username', username).eq('account_type', 'business').maybeSingle();
    if (userErr) return unreadPage(res, username, userErr);
    const { data: profile, error: profileErr } = bizUser ? await supabaseAdmin.from('BusinessProfile').select('business_type')
      .eq('business_user_id', bizUser.id).eq('is_published', true).maybeSingle() : {};
    if (profileErr) return unreadPage(res, username, profileErr);
    if (!profile) return res.status(404).json({ error: 'Business not found' });

    const page = await storefrontPage.forPage({
      businessUserId: bizUser.id, columns: PAGE_ITEM_COLUMNS, featuredFirst: true, offset: asked ? 0 : offset, limit: MORE_ITEMS, most: MORE_ITEMS, ids: asked,
    });
    if (page.unread) return unreadPage(res, username, new Error('catalog unread'));
    const [items, canAsk] = await Promise.all([
      attachBooking(page.items, { businessId: bizUser.id, viewerId: req.user?.id }),
      canAskQuote({ businessId: bizUser.id, businessType: profile.business_type, items: page.items, viewerId: req.user?.id }),
    ]);
    if (req.user) {
      res.set('Cache-Control', 'private, no-store');
    } else {
      res.set('Cache-Control', 'public, max-age=60, stale-while-revalidate=120');
      res.vary('Authorization, Cookie');
    }
    const shown = await attachWays(withAskQuote(items, canAsk), { businessId: bizUser.id, viewerId: req.user?.id, chosen: page.ways });
    return res.json({ items: shown, total: page.total, offset });
  } catch (err) {
    logger.error('Public business catalog error', { error: err.message, username: req.params.username });
    return res.status(500).json({ error: 'Failed to fetch items' });
  }
});

/**
 * GET /:username/:slug — Public business page by slug
 *
 * Returns the same payload as /:username, with currentPage.blocks resolved
 * from the requested slug's published revision.
 */
router.get('/:username/:slug', optionalAuth, async (req, res) => {
  try {
    const { username, slug } = req.params;

    const { data: bizUser, error: userErr } = await supabaseAdmin
      .from('User')
      .select('id, username, name, email, profile_picture_url, cover_photo_url, bio, tagline, average_rating, review_count, account_type, gigs_completed')
      .eq('username', username)
      .eq('account_type', 'business')
      .maybeSingle();

    if (userErr) return unreadPage(res, username, userErr);
    if (!bizUser) {
      return res.status(404).json({ error: 'Business not found' });
    }

    const { data: profile, error: profileErr } = await supabaseAdmin
      .from('BusinessProfile')
      .select('business_type, categories, description, logo_file_id, banner_file_id, public_email, public_phone, website, social_links, founded_year, employee_count, service_area, theme, attributes, avg_response_minutes, verification_status, verified_at, created_at')
      .eq('business_user_id', bizUser.id)
      .eq('is_published', true)
      .maybeSingle();

    if (profileErr) return unreadPage(res, username, profileErr);
    if (!profile) {
      return res.status(404).json({ error: 'Business profile not published' });
    }
    // The server's own attributes (proofs, the owner's business-file answers) are never public.
    if (profile.attributes) profile.attributes = withoutServerKeys(profile.attributes);
    profile.service_area = publicServiceArea(profile.service_area);

    const { data: locationRows } = await supabaseAdmin
      .from('BusinessLocation')
      .select(PUBLIC_LOCATION_COLUMNS)
      .eq('business_user_id', bizUser.id)
      .eq('is_active', true)
      .order('sort_order');
    // A home-based business that keeps its address private shows only its fuzzed point and no street.
    const places = (locationRows || []).map(toPublicBusinessLocation);

    // Their weekly hours, the holidays of the next 30 days, and whether each is open now.
    const { locations, hours: allHours, special_hours: specialHours } = await publicHours(places);

    // The featured catalog items, with storefront ordering (Wave D): each item's ordering fields and the page's
    // `commerce` object, read in one go. Never throws.
    const storefront = await storefrontPage.forPage({ businessUserId: bizUser.id, columns: PAGE_ITEM_COLUMNS, featuredFirst: true, locations });
    // Its punch card, and whether this viewer can buy its gift cards (Phase C1; never throws).
    const extras = pageExtras({ businessUserId: bizUser.id, viewer: req.user || null, commerce: storefront.commerce || null });
    // "Ask for a quote" (never throws); checked while the rest of the page is read.
    const asking = canAskQuote({ businessId: bizUser.id, businessType: profile.business_type, items: storefront.items, viewerId: req.user?.id });
    // Which of them can be booked online (never throws); read while the rest of the page is.
    const catalog = attachBooking(storefront.items, { businessId: bizUser.id, viewerId: req.user?.id });

    let reviewSummary = {
      average_rating: parseFloat(bizUser.average_rating) || null,
      review_count: bizUser.review_count || 0,
      distribution: { 5: 0, 4: 0, 3: 0, 2: 0, 1: 0 },
    };

    if (bizUser.review_count > 0) {
      // Counted in the database: reading the rows stops at the Data API's 1,000.
      const numbers = await businessReviews.summary(bizUser.id).catch((err) => {
        logger.warn('Public business page: review stars unread', { businessId: bizUser.id, error: err.message });
        return null;
      });
      if (numbers) reviewSummary = { ...reviewSummary, distribution: numbers.distribution, paid_customer_count: numbers.paid_customer_count };
    }

    const completedGigs = bizUser.gigs_completed || 0;
    const profileCreatedAt = profile.created_at ? new Date(profile.created_at) : null;
    const daysSinceCreation = profileCreatedAt
      ? (Date.now() - profileCreatedAt.getTime()) / (1000 * 60 * 60 * 24)
      : Infinity;
    const isNewBusiness = completedGigs < 3 && daysSinceCreation <= 30;

    const { data: pages } = await supabaseAdmin
      .from('BusinessPage')
      .select('id, slug, title, description, is_default, show_in_nav, icon_key, nav_order, published_revision')
      .eq('business_user_id', bizUser.id)
      .gt('published_revision', 0)
      .order('nav_order');

    const defaultPage = (pages || []).find((p) => p.is_default) || (pages || [])[0];
    const currentPage = (pages || []).find((p) => p.slug === slug);
    if (!currentPage) {
      return res.status(404).json({ error: 'Page not found' });
    }

    let currentPageBlocks = [];
    if (currentPage.published_revision > 0) {
      const { data: blocks } = await supabaseAdmin
        .from('BusinessPageBlock')
        .select('id, block_type, schema_version, sort_order, data, settings, location_id, show_from, show_until, is_visible')
        .eq('page_id', currentPage.id)
        .eq('revision', currentPage.published_revision)
        .eq('is_visible', true)
        .order('sort_order');

      const now = new Date();
      currentPageBlocks = (blocks || []).filter((b) => {
        if (b.show_from && new Date(b.show_from) > now) return false;
        if (b.show_until && new Date(b.show_until) <= now) return false;
        return true;
      });
    }

    if (!isSsrRead(req)) logPageView(req, bizUser.id);

    const [officialTrust, canAsk] = await Promise.all([trustFor(bizUser.id, req.user || null), asking]);
    // Its items couldn't be read this time: nobody keeps a page that shows it with nothing to sell.
    if (req.user || storefront.unread) {
      res.set('Cache-Control', 'private, no-store');
    } else {
      res.set('Cache-Control', 'public, max-age=60, stale-while-revalidate=120');
      res.vary('Authorization, Cookie');
    }

    // What else a customer can do with a service, where its business chose more than booking (never throws).
    const services = await attachWays(withAskQuote(await catalog, canAsk), {
      businessId: bizUser.id, viewerId: req.user?.id, chosen: storefront.ways, page: { profile, locations: locations || [], hours: allHours, canAsk },
    });
    res.json({
      business: {
        id: bizUser.id,
        username: bizUser.username,
        name: bizUser.name,
        profile_picture_url: bizUser.profile_picture_url,
        cover_photo_url: bizUser.cover_photo_url,
        bio: bizUser.bio,
        tagline: bizUser.tagline,
        average_rating: parseFloat(bizUser.average_rating) || null,
        review_count: bizUser.review_count || 0,
      },
      profile: {
        ...profile,
        avg_response_minutes: profile.avg_response_minutes || null,
      },
      locations: locations || [],
      hours: allHours,
      special_hours: specialHours,
      catalog: services,
      catalog_total: storefront.total,
      ...(storefront.commerce ? { commerce: storefront.commerce } : {}),
      ...(await extras),
      can_ask_quote: canAsk,
      review_summary: reviewSummary,
      trust: {
        is_new_business: isNewBusiness,
        verification_status: profile.verification_status || 'unverified',
        verified_at: profile.verified_at || null,
        verification_badge: profile.verification_status === 'government_verified'
          ? 'gov_verified'
          : (profile.verification_status === 'document_verified' ? 'verified' : null),
      },
      pages: pages || [],
      defaultPage: defaultPage || null,
      currentPage: {
        ...currentPage,
        blocks: currentPageBlocks,
      },
      ...(officialTrust || {}),
    });
  } catch (err) {
    logger.error('Public business slug page error', {
      error: err.message,
      username: req.params.username,
      slug: req.params.slug,
    });
    res.status(500).json({ error: 'Failed to fetch business page' });
  }
});

/**
 * GET /:username — Public business profile
 *
 * Returns:
 *   - business: User row (public fields)
 *   - profile: BusinessProfile row
 *   - locations: Active BusinessLocations
 *   - hours: BusinessHours for all locations; special_hours: their holidays of the next 30 days
 *   - catalog: Top featured catalog items
 *   - review_summary: Rating distribution + totals
 *   - trust: { is_new_business }
 *   - pages: Published BusinessPages with default page blocks
 */
router.get('/:username', optionalAuth, async (req, res) => {
  try {
    const { username } = req.params;

    // 1. Get business user
    const { data: bizUser, error: userErr } = await supabaseAdmin
      .from('User')
      .select('id, username, name, email, profile_picture_url, cover_photo_url, bio, tagline, average_rating, review_count, account_type, gigs_completed')
      .eq('username', username)
      .eq('account_type', 'business')
      .maybeSingle();

    if (userErr) return unreadPage(res, username, userErr);
    if (!bizUser) {
      return res.status(404).json({ error: 'Business not found' });
    }

    // 2. Get published profile
    const { data: profile, error: profileErr } = await supabaseAdmin
      .from('BusinessProfile')
      .select('business_type, categories, description, logo_file_id, banner_file_id, public_email, public_phone, website, social_links, founded_year, employee_count, service_area, theme, attributes, avg_response_minutes, verification_status, verified_at, created_at')
      .eq('business_user_id', bizUser.id)
      .eq('is_published', true)
      .maybeSingle();

    if (profileErr) return unreadPage(res, username, profileErr);
    if (!profile) {
      return res.status(404).json({ error: 'Business profile not published' });
    }
    // The server's own attributes (proofs, the owner's business-file answers) are never public.
    if (profile.attributes) profile.attributes = withoutServerKeys(profile.attributes);
    profile.service_area = publicServiceArea(profile.service_area);

    // 3. Get active locations
    const { data: locationRows } = await supabaseAdmin
      .from('BusinessLocation')
      .select(PUBLIC_LOCATION_COLUMNS)
      .eq('business_user_id', bizUser.id)
      .eq('is_active', true)
      .order('sort_order');
    // A home-based business that keeps its address private shows only its fuzzed point and no street.
    const places = (locationRows || []).map(toPublicBusinessLocation);

    // Their weekly hours, the holidays of the next 30 days, and whether each is open now.
    const { locations, hours: allHours, special_hours: specialHours } = await publicHours(places);

    // 5. The featured catalog items, with storefront ordering (Wave D): each item's ordering fields and the page's
    // `commerce` object, read in one go. Never throws.
    const storefront = await storefrontPage.forPage({ businessUserId: bizUser.id, columns: PAGE_ITEM_COLUMNS, featuredFirst: true, locations });
    // Its punch card, and whether this viewer can buy its gift cards (Phase C1; never throws).
    const extras = pageExtras({ businessUserId: bizUser.id, viewer: req.user || null, commerce: storefront.commerce || null });
    // "Ask for a quote" (never throws); checked while the rest of the page is read.
    const asking = canAskQuote({ businessId: bizUser.id, businessType: profile.business_type, items: storefront.items, viewerId: req.user?.id });
    // Which of them can be booked online (never throws); read while the rest of the page is.
    const catalog = attachBooking(storefront.items, { businessId: bizUser.id, viewerId: req.user?.id });

    // 6. Review summary: distribution by star + totals
    let reviewSummary = {
      average_rating: parseFloat(bizUser.average_rating) || null,
      review_count: bizUser.review_count || 0,
      distribution: { 5: 0, 4: 0, 3: 0, 2: 0, 1: 0 },
    };

    if (bizUser.review_count > 0) {
      // Counted in the database: reading the rows stops at the Data API's 1,000.
      const numbers = await businessReviews.summary(bizUser.id).catch((err) => {
        logger.warn('Public business page: review stars unread', { businessId: bizUser.id, error: err.message });
        return null;
      });
      if (numbers) reviewSummary = { ...reviewSummary, distribution: numbers.distribution, paid_customer_count: numbers.paid_customer_count };
    }

    // 7. New business status
    const completedGigs = bizUser.gigs_completed || 0;
    const profileCreatedAt = profile.created_at ? new Date(profile.created_at) : null;
    const daysSinceCreation = profileCreatedAt
      ? (Date.now() - profileCreatedAt.getTime()) / (1000 * 60 * 60 * 24)
      : Infinity;
    const isNewBusiness = completedGigs < 3 && daysSinceCreation <= 30;

    // 8. Published pages
    const { data: pages } = await supabaseAdmin
      .from('BusinessPage')
      .select('id, slug, title, description, is_default, show_in_nav, icon_key, nav_order, published_revision')
      .eq('business_user_id', bizUser.id)
      .gt('published_revision', 0)
      .order('nav_order');

    // Get blocks for default page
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

      const now = new Date();
      defaultBlocks = (blocks || []).filter(b => {
        if (b.show_from && new Date(b.show_from) > now) return false;
        if (b.show_until && new Date(b.show_until) <= now) return false;
        return true;
      });
    }

    // 9. Log profile view (fire-and-forget, skipped for SSR/crawler renders)
    if (!isSsrRead(req)) logPageView(req, bizUser.id);

    // Licence, bond and insurance lines from records a proof linked (business_claim on for this viewer); its booking
    // page and live Business Moments (business-discovery-map CONTRACT §11; no Moments signed out).
    const [officialTrust, canAsk, booking, live] = await Promise.all([
      trustFor(bizUser.id, req.user || null), asking, ...businessCardExtras(bizUser.id, req.user?.id)]);
    // Its items couldn't be read this time: nobody keeps a page that shows it with nothing to sell.
    if (req.user || storefront.unread) {
      res.set('Cache-Control', 'private, no-store');
    } else {
      res.set('Cache-Control', 'public, max-age=60, stale-while-revalidate=120');
      res.vary('Authorization, Cookie');
    }

    // What else a customer can do with a service, where its business chose more than booking (never throws).
    const services = await attachWays(withAskQuote(await catalog, canAsk), {
      businessId: bizUser.id, viewerId: req.user?.id, chosen: storefront.ways, page: { profile, locations: locations || [], hours: allHours, canAsk },
    });
    res.json({
      business: {
        id: bizUser.id,
        username: bizUser.username,
        name: bizUser.name,
        profile_picture_url: bizUser.profile_picture_url,
        cover_photo_url: bizUser.cover_photo_url,
        bio: bizUser.bio,
        tagline: bizUser.tagline,
        average_rating: parseFloat(bizUser.average_rating) || null,
        review_count: bizUser.review_count || 0,
      },
      profile: {
        ...profile,
        avg_response_minutes: profile.avg_response_minutes || null,
      },
      locations: locations || [],
      hours: allHours,
      special_hours: specialHours,
      catalog: services,
      catalog_total: storefront.total,
      ...(storefront.commerce ? { commerce: storefront.commerce } : {}),
      ...(await extras),
      can_ask_quote: canAsk,
      booking,
      active_moments: live,
      review_summary: reviewSummary,
      trust: {
        is_new_business: isNewBusiness,
        verification_status: profile.verification_status || 'unverified',
        verified_at: profile.verified_at || null,
        verification_badge: profile.verification_status === 'government_verified'
          ? 'gov_verified'
          : (profile.verification_status === 'document_verified' ? 'verified' : null),
      },
      pages: pages || [],
      defaultPage: defaultPage
        ? { ...defaultPage, blocks: defaultBlocks }
        : null,
      ...(officialTrust || {}),
    });
  } catch (err) {
    logger.error('Public business page error', { error: err.message, username: req.params.username });
    res.status(500).json({ error: 'Failed to fetch business profile' });
  }
});


module.exports = router;
