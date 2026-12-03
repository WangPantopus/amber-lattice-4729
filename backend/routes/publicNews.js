// ============================================================
// Around you's public news pages (AYM, December 2, 2026; CONTRACT.md §3.4), mounted at /api/public/news. Public,
// read-only, the same answer for everyone; no session is read and nothing is written per visit.
//   GET /api/public/news/sitemap                       every public story page and hub, for the web's sitemap
//   GET /api/public/news/by-post/:postId               a post's story page (its anchor post or another outlet's)
//   GET /api/public/news/story/:state/:city/:slug      one story page: { story, brief, timeline, sources,
//                                                      canonical_url, json_ld }
//   GET /api/public/news/:state/:city?before=          a place's hub: { place_label, stories, next, indexable }
// Only stories with a written Pantopus Brief are public; anything else answers 404 { code: 'STORY_NOT_FOUND' }
// (a hub with fewer than three: { code: 'HUB_NOT_FOUND' }).
// ============================================================

const express = require('express');
const rateLimit = require('express-rate-limit');
const { clientIpKey } = require('../utils/clientIpKey');
const logger = require('../utils/logger');
const publicNews = require('../services/aroundYou/publicNews');

const router = express.Router();

// The web's servers render these pages (and keep them a few minutes); a crawler reading every page brings a few
// hundred renders a minute from the same servers, as with the county pages.
router.use(rateLimit({
  windowMs: 60 * 1000,
  limit: 600,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  keyGenerator: (req) => `public-news:${clientIpKey(req)}`,
  // The web's own servers (they carry the edge secret, middleware/edgeClientIp.js) render every visitor's page from
  // here: they are not held to a visitor's budget. A visitor's address they forward is.
  skip: (req) => Boolean(req.viaWebEdge) && !req.headers['x-forwarded-for'],
  message: { error: 'RATE_LIMITED', message: 'Too many requests. Please try again later.' },
}));

function cached(res, seconds = 300) {
  res.set('Cache-Control', `public, max-age=${seconds}, stale-while-revalidate=${seconds * 2}`);
}

router.get('/sitemap', async (req, res) => {
  try {
    cached(res, 900);
    return res.json(await publicNews.sitemap());
  } catch (err) {
    logger.error('Public news sitemap error', { error: err.message });
    return res.status(500).json({ error: 'Failed to load the news pages' });
  }
});

router.get('/by-post/:postId', async (req, res) => {
  try {
    const answer = await publicNews.storyByPost(req.params.postId);
    if (!answer) return res.status(404).json({ code: 'STORY_NOT_FOUND' });
    cached(res);
    return res.json(answer);
  } catch (err) {
    logger.error('Public news by-post error', { error: err.message });
    return res.status(500).json({ error: 'Failed to load this story' });
  }
});

router.get('/story/:state/:city/:slug', async (req, res) => {
  try {
    const { state, city, slug } = req.params;
    const answer = await publicNews.storyAt(state, city, slug);
    if (!answer) return res.status(404).json({ code: 'STORY_NOT_FOUND' });
    cached(res);
    return res.json(answer);
  } catch (err) {
    logger.error('Public news story error', { error: err.message });
    return res.status(500).json({ error: 'Failed to load this story' });
  }
});

router.get('/:state/:city', async (req, res) => {
  try {
    const { state, city } = req.params;
    // Any `before` but the cursor a page gave out (a list, an empty one, a long one) is a page that doesn't exist.
    const before = req.query.before === undefined ? null : (typeof req.query.before === 'string' ? req.query.before : '');
    const answer = await publicNews.hubAt(state, city, { before });
    if (!answer) return res.status(404).json({ code: 'HUB_NOT_FOUND' });
    cached(res);
    return res.json(answer);
  } catch (err) {
    if (err.code === 'BAD_CURSOR') return res.status(400).json({ code: 'BAD_CURSOR' });
    logger.error('Public news hub error', { error: err.message });
    return res.status(500).json({ error: 'Failed to load this place\'s news' });
  }
});

module.exports = router;
