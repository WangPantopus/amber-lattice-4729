/**
 * Around you's Story Reader and preferences (AYM, December 2, 2026; CONTRACT.md §3.3), mounted at /api/around-you.
 *
 *   GET  /stories/:key                 one story: { story, brief, timeline, sources, prev_story, next_story }.
 *                                      `key` is the story's id, its post's id (or another outlet's post in it) or its
 *                                      slug. ?wait=1 waits up to 20 seconds for a brief being written.
 *   GET  /preferences                  { muted_topics, topics: [{ id, label, mutable }] }
 *   PUT  /preferences { muted_topics } the same, after replacing the person's Around you topic mutes.
 *   POST /sources/:storySourceId/feedback { reason: 'not_local' | 'low_quality' | 'broken_link' } → { ok: true }
 *                                      (counted by AYM-SOURCES' services/aroundYou/sourceHealth.js)
 *
 * Reactions, replies, saves and reposts of a story are its post's (story.post_id), through the post routes.
 */

const express = require('express');
const rateLimit = require('express-rate-limit');
const Joi = require('joi');
const verifyToken = require('../middleware/verifyToken');
const supabaseAdmin = require('../config/supabaseAdmin');
const logger = require('../utils/logger');
const { clientIpKey } = require('../utils/clientIpKey');

const router = express.Router();

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const KEY = /^[a-z0-9][a-z0-9-]{2,140}$/i;
const REASONS = ['not_local', 'low_quality', 'broken_link'];
const WAIT_MS = 20_000;

// A person flags sources at most this often (each source once a day per person: services/aroundYou/sourceHealth.js).
const feedbackLimiter = rateLimit({
  windowMs: 60 * 60 * 1000,
  limit: 30,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  keyGenerator: (req) => req.user?.id || clientIpKey(req),
  message: { error: 'RATE_LIMITED', message: 'Too many reports. Please try again later.' },
});

router.get('/stories/:key', verifyToken, async (req, res) => {
  res.set('Cache-Control', 'private, no-store');
  const key = String(req.params.key || '').trim();
  if (!UUID.test(key) && !KEY.test(key)) return res.status(404).json({ code: 'STORY_NOT_FOUND' });
  try {
    const { storyDetail } = require('../services/aroundYouService');
    const wait = req.query.wait === '1' || req.query.wait === 'true';
    const answer = await storyDetail(key.toLowerCase(), req.user.id, { waitMs: wait ? WAIT_MS : 0 });
    if (!answer) return res.status(404).json({ code: 'STORY_NOT_FOUND' });
    return res.json(answer);
  } catch (err) {
    logger.error('Around you story error', { error: err.message });
    return res.status(500).json({ error: 'Failed to load this story' });
  }
});

router.get('/preferences', verifyToken, async (req, res) => {
  res.set('Cache-Control', 'private, no-store');
  try {
    const { readMutedTopics, preferencesOf } = require('../services/aroundYou/magazine');
    return res.json(preferencesOf(await readMutedTopics(req.user.id)));
  } catch (err) {
    logger.error('Around you preferences error', { error: err.message });
    return res.status(500).json({ error: 'Failed to load your Around you topics' });
  }
});

const preferencesBody = Joi.object({
  muted_topics: Joi.array().items(Joi.string().max(40)).max(20).required(),
}).unknown(true);

router.put('/preferences', verifyToken, async (req, res) => {
  res.set('Cache-Control', 'private, no-store');
  const { error: invalid, value } = preferencesBody.validate(req.body || {});
  if (invalid) return res.status(400).json({ error: 'muted_topics must be a list of topic ids' });
  try {
    const { writeMutedTopics, preferencesOf } = require('../services/aroundYou/magazine');
    const { invalidateFilterCache } = require('../services/feedService');
    const muted = await writeMutedTopics(req.user.id, value.muted_topics);
    // The next read of Around you and the briefings sees the change at once.
    invalidateFilterCache(req.user.id);
    return res.json(preferencesOf(muted));
  } catch (err) {
    logger.error('Around you preferences update error', { error: err.message });
    return res.status(500).json({ error: 'Failed to save your Around you topics' });
  }
});

router.post('/sources/:storySourceId/feedback', verifyToken, feedbackLimiter, async (req, res) => {
  const { storySourceId } = req.params;
  const reason = req.body?.reason;
  if (!UUID.test(String(storySourceId || ''))) return res.status(404).json({ code: 'SOURCE_NOT_FOUND' });
  if (!REASONS.includes(reason)) return res.status(400).json({ error: `reason must be one of ${REASONS.join(', ')}` });
  try {
    const { data: source, error } = await supabaseAdmin.from('around_you_story_sources')
      .select('id, source_id, story:around_you_stories!inner(region)')
      .eq('id', storySourceId).maybeSingle();
    if (error) throw error;
    if (!source) return res.status(404).json({ code: 'SOURCE_NOT_FOUND' });
    // AYM-SOURCES' source health counts it (five reports quarantine a source; a broken link re-reads the feed). The
    // person's id only stops repeat reports, in memory for a day; it is never stored or logged.
    const { flagSource } = require('../services/aroundYou/sourceHealth');
    await flagSource({
      sourceId: source.source_id, region: source.story?.region || null, reason, reporterKey: req.user.id,
    });
    return res.json({ ok: true });
  } catch (err) {
    logger.error('Around you source feedback error', { error: err.message });
    return res.status(500).json({ error: 'Failed to send this report' });
  }
});

module.exports = router;
