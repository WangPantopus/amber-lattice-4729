'use strict';

/**
 * The content gate on a campaign's creative (spec gate EG3): it runs after the card is charged and before the
 * campaign is handed to dispatch. Nothing new is judged here: the words go through the Post check
 * (services/ai/postCheck.js) and the pictures through the Moments picture check (services/moments/momentCheck.js).
 *
 *   passed     nothing found; the campaign goes on to dispatch
 *   rejected   the words read as an attack or a picture was flagged; the business is refunded in full
 *   unchecked  the word check didn't run or failed, or a picture could not be looked at (no model, an outage, a picture we can't
 *              fetch); the campaign waits as `funded` and the lifecycle job tries again
 *
 * A phone number or a street address in an ad is ordinary (it is the shop's own), so those Post findings pass; so do
 * capitals and exclamation marks.
 */

const logger = require('../../utils/logger');

const PICTURE_KEY = /(image|photo|picture|hero|logo|media)/i;
const LINK_CONTAINER_KEY = /^(cta|order_target|link|website)$/i;
const MAX_PICTURES = 3;
const MAX_PICTURE_BYTES = 12 * 1024 * 1024;
const FETCH_MS = 8000;

/** Every string in the creative, split into words to read and pictures to look at. */
function partsOf(campaign) {
  const words = [];
  const pictures = [];
  const walk = (value, key, inLinkContainer = false) => {
    if (typeof value === 'string') {
      const text = value.trim();
      if (!text) return;
      // Never treat an external CTA/destination URL (e.g. https://myshop.com/menu.png) as an uploaded campaign picture.
      const isPicture = !inLinkContainer
        && (PICTURE_KEY.test(key || '') || /^https?:\/\/\S+\.(jpe?g|png|webp|heic)(\?\S*)?$/i.test(text));
      if (isPicture) pictures.push(text);
      else if (!/^https?:\/\//i.test(text)) words.push(text);
    } else if (Array.isArray(value)) {
      value.forEach((item) => walk(item, key, inLinkContainer));
    } else if (value && typeof value === 'object') {
      Object.entries(value).forEach(([childKey, child]) => {
        walk(child, childKey, inLinkContainer || LINK_CONTAINER_KEY.test(childKey));
      });
    }
  };
  walk(campaign.creative_payload || {}, '');
  return { title: String(campaign.name || ''), words, pictures: pictures.slice(0, MAX_PICTURES), pictureCount: pictures.length };
}

/** Hosts our own uploads are served from; a creative's picture anywhere else is not fetched. */
function ownHosts() {
  const hosts = new Set();
  for (const [name, value] of Object.entries(process.env)) {
    if (!value || !/(^SUPABASE_URL$|_CDN_URL$|_PUBLIC_URL$|^CLOUDFRONT_|^MEDIA_PUBLIC_HOSTS$)/.test(name)) continue;
    for (const part of String(value).split(',')) {
      try { hosts.add(new URL(part.includes('://') ? part.trim() : `https://${part.trim()}`).host); } catch (_) { /* not a host */ }
    }
  }
  return hosts;
}

async function pictureBytes(ref) {
  let url;
  try { url = new URL(ref); } catch (_) { return null; }
  // Our own uploads: the public file storage itself (where a campaign's photo is kept) or a host the environment names.
  // eslint-disable-next-line global-require
  const ownUpload = require('../s3Service').isPublicStorageUrl(ref);
  if (!/^https?:$/.test(url.protocol) || !(ownUpload || ownHosts().has(url.host))) return null;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), FETCH_MS);
  try {
    const response = await fetch(url, { signal: controller.signal, redirect: 'error' });
    if (!response.ok) return null;
    const buffer = Buffer.from(await response.arrayBuffer());
    return buffer.length > 0 && buffer.length <= MAX_PICTURE_BYTES ? buffer : null;
  } catch (_) {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * @returns {Promise<{ status: 'passed'|'rejected'|'unchecked', reasons: string[] }>} Never throws.
 */
async function checkCreative(campaign) {
  const parts = partsOf(campaign);
  const reasons = [];
  try {
    const content = parts.words.join('\n');
    if (content || parts.title) {
      // eslint-disable-next-line global-require
      const { checkPost, TONE_MESSAGES } = require('../ai/postCheck');
      const findings = await checkPost({
        userId: campaign.created_by_user_id || campaign.business_user_id, title: parts.title, content, postType: 'deal',
        orThrow: true,
      });
      const attacks = [TONE_MESSAGES.insults, TONE_MESSAGES.threat, TONE_MESSAGES.shaming];
      if (findings.some((finding) => finding.kind === 'tone' && attacks.includes(finding.message))) reasons.push('words');
    }
  } catch (err) {
    logger.warn('campaignMoney.moderation_words_failed', { campaignId: campaign.id, error: err.message });
    // Words the model won't read at all aren't sent, and asking again gets the same answer.
    if (err.name !== 'AIRefusalError') return { status: 'unchecked', reasons: ['word_check_unavailable'] };
    reasons.push('words');
  }

  if (parts.pictures.length > 0) {
    try {
      // eslint-disable-next-line global-require
      const media = require('../moments/momentMedia');
      // eslint-disable-next-line global-require
      const { checkPictures } = require('../moments/momentCheck');
      const images = [];
      for (const ref of parts.pictures) {
        const bytes = await pictureBytes(ref);
        const image = bytes ? await media.checkImage(bytes) : null;
        if (image) images.push(image);
      }
      if (images.length < parts.pictures.length) {
        if (reasons.length === 0) return { status: 'unchecked', reasons: ['picture_unreadable'] };
      } else {
        const result = await checkPictures(images);
        if (result.status === 'flagged') reasons.push(...result.reasons.map((reason) => `picture:${reason}`));
        else if (result.status !== 'passed' && reasons.length === 0) return { status: 'unchecked', reasons: ['picture_check_unavailable'] };
      }
    } catch (err) {
      logger.warn('campaignMoney.moderation_pictures_failed', { campaignId: campaign.id, error: err.message });
      if (reasons.length === 0) return { status: 'unchecked', reasons: ['picture_check_unavailable'] };
    }
  }
  return reasons.length > 0 ? { status: 'rejected', reasons } : { status: 'passed', reasons: [] };
}

module.exports = { checkCreative, partsOf };
