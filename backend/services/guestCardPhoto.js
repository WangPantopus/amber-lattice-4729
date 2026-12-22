/**
 * A sender's own picture on the front of a card made without an account (services/cardOccasions; docs/product/
 * any-day-cards-2026-12-22): drawn as a photo card's is, in one of its three plain frames.
 *
 * Its sender has no account and a `File` row needs one, so there is none. The picture is one private object under a key
 * only this server can make, named by its card, and the rest of what is known of it (its size, its shape, where it is) is
 * in the card's private stored copy, beside the note: never in the Mail row, never in a log.
 *
 * It is cleaned as every card's photo is (holidayCardMedia.cardPhoto: upright, at most 2400 px on its long side, no
 * location, camera or other tags; the original is never kept). Only someone with the card's link reads it, once its seal
 * has lifted (GET /api/mailbox/claim/:mailId/card-media/:fileId), and their page covers it until they tap. It is removed
 * as its sender takes the card back, and by the nightly cleanup once the link no longer works. The picture on a card
 * someone reported stays until the link would have run out, for whoever looks into it: its key begins with the card's id.
 */
const crypto = require('crypto');
const supabaseAdmin = require('../config/supabaseAdmin');
const { CARD_MEDIA_BUCKET } = require('../config/aws');
const s3 = require('./s3Service');
const holidayCards = require('./holidayCards');
const logger = require('../utils/logger');

const PREFIX = 'card-guest-photo/';
const DAY_MS = 24 * 60 * 60 * 1000;
// More than there will be cards waiting at once for a long while; what a night doesn't reach, the next one does.
const CLEANUP_MAX = 20000;

/** Whether this card's front is its sender's own picture, kept here (not a signed-in person's photo card). */
const isOn = (mail) => holidayCards.isGuestCard(mail) && holidayCards.isPhotoCardDesign(mail.mail_extracted.card.design);
const keyOf = (mailId) => {
  const secret = holidayCards.cardLinkToken(mailId, 'card-guest-photo');
  if (!secret) throw new Error('no card photo secret');
  return `${PREFIX}${mailId}_${secret}.jpg`;
};
/** The id its card's read names it by: always the same for a card, and it opens nothing by itself. */
const fileIdOf = (mailId) => holidayCards.requestRowId('guest_photo', mailId);
/** What a send's digest counts of it: the same picture sent again is the same card. */
const hashOf = (buffer) => crypto.createHash('sha256').update(buffer).digest('hex');

/**
 * Stores a cleaned picture ({ buffer, width, height }, holidayCardMedia.cardPhoto) for the card `mailId`, before the card
 * is stored. Answers what the card's private copy keeps of it (`media.photo`). Throws when it can't be stored; one whose
 * card then isn't is removed by the cleanup.
 */
async function store(mailId, { buffer, width, height }) {
  const key = keyOf(mailId);
  await s3.uploadToS3(buffer, key, 'image/jpeg', { 'pantopus-card-id': String(mailId), 'pantopus-sha256': hashOf(buffer) },
    { contentLength: buffer.length, bucket: CARD_MEDIA_BUCKET, privateFile: true });
  return { file_id: fileIdOf(mailId), kind: 'photo', mime_type: 'image/jpeg', size: buffer.length, width, height, alt: null, key, bucket: CARD_MEDIA_BUCKET };
}

/** The picture as holidayCardMedia.send reads a stored file, from the card's private copy; null when it has none. */
function fileOf(mail, payload) {
  const photo = isOn(mail) ? payload?.body?.payload?.media?.photo : null;
  if (!photo?.key || !String(photo.key).startsWith(`${PREFIX}${mail.id}_`)) return null;
  return { id: photo.file_id, file_path: photo.key, file_size: photo.size, mime_type: photo.mime_type,
    metadata: { kind: 'photo', storage_bucket: photo.bucket } };
}

/** Removes a card's picture. Best effort: what stays has no reader, and the nightly cleanup removes it. */
async function remove(mailId) {
  try {
    await s3.deleteFromS3(keyOf(mailId), CARD_MEDIA_BUCKET);
  } catch (error) {
    logger.warn('Guest card photo not removed', { mailId, error: error.message });
  }
}

/** Whether a stored picture's card may still be opened, or was reported and might be looked into. */
function stillNeeded(mail, now) {
  if (!(Date.parse(mail.escrow_expires_at) > now.getTime())) return false;
  if (mail.escrow_status === 'withdrawn') return mail.mail_extracted?.card?.withdrawn?.reason === 'reported';
  return mail.escrow_status !== 'expired';
}

/**
 * The nightly cleanup (jobs/cardMediaCleanup): a picture whose card was never stored, was taken back, or no longer opens.
 * One stored in the last day is left, as its card may be on its way. Answers how many went.
 */
async function cleanup(now = new Date()) {
  const keys = await s3.listKeysWrittenBefore(PREFIX, now.getTime() - DAY_MS, CLEANUP_MAX, CARD_MEDIA_BUCKET);
  let removed = 0;
  for (let i = 0; i < keys.length; i += 200) {
    const byCard = new Map(keys.slice(i, i + 200)
      .map((key) => [/^card-guest-photo\/([0-9a-f-]{36})_[A-Za-z0-9_-]+\.jpg$/.exec(key)?.[1], key]).filter(([id]) => id));
    if (!byCard.size) continue;
    const { data, error } = await supabaseAdmin.from('Mail').select('id, escrow_status, escrow_expires_at, mail_extracted').in('id', [...byCard.keys()]);
    if (error) throw new Error(error.message);
    const kept = new Set((data || []).filter((mail) => stillNeeded(mail, now)).map((mail) => String(mail.id)));
    for (const [id, key] of byCard) if (!kept.has(id) && await s3.deleteFromS3(key, CARD_MEDIA_BUCKET)) removed += 1;
  }
  return removed;
}

module.exports = { PREFIX, isOn, fileIdOf, hashOf, store, fileOf, remove, cleanup };
