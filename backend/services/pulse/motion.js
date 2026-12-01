'use strict';

// Pulse, reinvented, phase 5: a Live Photo's motion on a Moment (coord CONTRACT 10b, PHASE-5 piece C). The motion clip of
// a Live Photo (Android: a motion photo) is kept beside the Moment's photo: stored in the same private bucket, in the
// Moment's own folder (so the 7-day cleanup, Delete, Delete for good and a deleted account remove it with the photo, and
// a kept Moment keeps it), and handed out as the same short signed link, only while the photo's link is, and to nobody
// but its author until the clip's own frames have passed the picture check (a clip can show what its still does not).
// Its sound is kept as it came; the new viewers play it silently once and with sound on press and hold. A switched-off
// reader and the 2.1.6 apps never get it: the still.

const media = require('../moments/momentMedia');
const penName = require('../penName');
const { cleanUploadedPhoto, MediaNotCleanedError } = require('../photoMetadata');
const { removeVideoMetadata, UnreadableVideoError } = require('../videoMetadata');
const logger = require('../../utils/logger');

const MAX_BYTES = 15 * 1024 * 1024;
const MAX_MS = 4000;
const TOLERANCE_MS = 250;
const TYPES = { 'video/quicktime': 'mov', 'video/mp4': 'mp4' };

// Required when used: momentStore requires this file for its answers.
// eslint-disable-next-line global-require
const momentStore = () => require('../moments/momentStore');

function invalid(message) {
  return momentStore().fail(400, 'MOTION_INVALID', message);
}

/** The clip's own pictures, checked as a video's frames are; refuses one the check flags (or can't check under a made-up name). */
async function checkFrames(row, frameFiles, store) {
  const frames = (frameFiles || []).slice(0, 2);
  if (!frames.length) throw invalid('Send one or two JPEG frames from the motion clip as "frames[]", as for a video.');
  const pictures = [];
  for (const frame of frames) {
    if (frame.size > media.MAX_STILL_BYTES) throw store.fail(413, 'MEDIA_TOO_LARGE', 'This picture is too large.');
    try {
      await cleanUploadedPhoto(frame);
    } catch (error) {
      if (error instanceof MediaNotCleanedError) throw store.fail(error.status, error.code, error.message);
      throw error;
    }
    if (frame.mimetype !== 'image/jpeg') throw invalid('The motion clip\'s frames are JPEG pictures.');
    // The frame as the picture check reads it: decoded and written again as a small JPEG, with nothing of the file it
    // came from. One that can't be read is refused (it used to go to the check as nothing at all).
    const picture = await media.checkImage(frame.buffer);
    if (!picture) throw invalid('A frame of the motion clip could not be read.');
    pictures.push(picture);
  }
  // Kept for a later check as exactly those pictures, never the bytes the app sent.
  const cleaned = pictures.map((picture) => Buffer.from(picture, 'base64'));
  // Required when used: momentCheck requires momentStore, which requires this file.
  // eslint-disable-next-line global-require
  const result = await require('../moments/momentCheck').checkPictures(pictures, { madeUpName: penName.isPenNameRow(row) });
  if (result.status === 'flagged' || (result.status === 'unchecked' && penName.isPenNameRow(row))) {
    throw store.fail(422, 'MOTION_REFUSED', "This motion can't be shown with the photo.");
  }
  return { status: result.status, frames: cleaned };
}

/**
 * POST /moments/:id/motion — the motion clip of the author's own photo Moment (CONTRACT 10b), after its photo is up,
 * with one or two frames from it (checked as a video's are). The clip's metadata (its place, the phone's name) is taken
 * off before it is stored. The same file again answers as a success; a different clip once one is there is 409.
 */
async function upload(id, user, { file = null, frames = [] } = {}) {
  const store = momentStore();
  const row = await store.ownMoment(id, user.id);
  if (!row) throw store.fail(404, 'MOMENT_NOT_FOUND', 'This Moment could not be found.');
  if (store.momentState(row) === 'ended') throw store.fail(410, 'MOMENT_ENDED', 'This Moment has ended.');
  const m = store.meta(row);
  if (m.kind !== 'photo') throw invalid('A Live Photo\'s motion goes with a photo.');
  if (!m.media?.key) throw invalid('Post the photo first.');
  if (!file?.buffer?.length) throw invalid('Send the motion clip as "file".');
  const type = String(file.mimetype || '').toLowerCase().split(';')[0];
  if (!TYPES[type]) throw invalid('Send the motion clip as a QuickTime or MP4 video.');
  if (file.buffer.length > MAX_BYTES) throw store.fail(413, 'MEDIA_TOO_LARGE', 'This motion clip is too large to post.');
  let durationMs;
  try {
    ({ durationMs } = media.videoFacts(file.buffer));
  } catch {
    throw invalid('This motion clip could not be read.');
  }
  if (!(durationMs > 0) || durationMs > MAX_MS + TOLERANCE_MS) throw invalid('A Live Photo\'s motion can be up to four seconds.');
  const digest = media.sha256(file.buffer);
  if (m.motion?.key) {
    if (m.motion.upload_sha256 === digest) return row;
    throw store.fail(409, 'MOTION_EXISTS', 'This Moment already has its motion. Take it off first.');
  }
  const { status: checked, frames: checkedFrames } = await checkFrames(row, frames, store);
  try {
    await removeVideoMetadata(file.buffer);
  } catch (error) {
    if (error instanceof UnreadableVideoError) throw invalid('This motion clip could not be read.');
    throw error;
  }
  const bucket = await media.privateBucket(m.media?.bucket);
  const key = media.keyFor(media.folderOwner(row), row.id, 'motion', digest, TYPES[type]);
  await media.put(bucket, key, file.buffer, type);
  // The picture check couldn't run (no answer from the model just then): the clip stays with its author only, and
  // its frames are kept beside it so the housekeeping job can check it again (recheckUnchecked). Without them a clip
  // that met one outage stayed hidden from everyone else for good.
  const frameKeys = [];
  if (checked === 'unchecked') {
    for (const [index, buffer] of checkedFrames.entries()) {
      const frameKey = media.keyFor(media.folderOwner(row), row.id, `motion-frame-${index + 1}`, media.sha256(buffer), 'jpg');
      await media.put(bucket, frameKey, buffer, 'image/jpeg');
      frameKeys.push(frameKey);
    }
  }
  const stored = {
    key, bucket, content_type: type, duration_ms: durationMs, upload_sha256: digest, check: checked,
    ...(frameKeys.length ? { frame_keys: frameKeys, check_attempts: 1 } : {}),
  };
  // Written against the Moment as it is then, so a sound or a mark saved at the same moment keeps its part.
  // (A change worked out as nothing leaves the row as it is: another clip got there first.)
  const updated = await store.changeMoment(row, (now) => (now.motion?.key ? null : { motion: stored }), { archived_at: null });
  // Not kept (the Moment ended meanwhile, or another clip got there first): the files just stored go again.
  const dropStored = () => media.removeKeys(bucket, [key, ...frameKeys])
    .catch((error) => logger.warn('moments.motion_orphan_left', { momentId: id, error: error.message }));
  if (!updated) {
    await dropStored();
    throw store.fail(410, 'MOMENT_ENDED', 'This Moment has ended.');
  }
  if (store.meta(updated).motion?.upload_sha256 !== digest) {
    await dropStored();
    throw store.fail(409, 'MOTION_EXISTS', 'This Moment already has its motion. Take it off first.');
  }
  logger.info('moments.motion_added', { momentId: id, duration_ms: durationMs, bytes: file.buffer.length });
  return updated;
}

/** DELETE /moments/:id/motion — the author takes the motion off while the Moment is live; the photo stays. */
async function remove(id, user) {
  const store = momentStore();
  const row = await store.ownMoment(id, user.id);
  if (!row) throw store.fail(404, 'MOMENT_NOT_FOUND', 'This Moment could not be found.');
  if (store.momentState(row) === 'ended') throw store.fail(410, 'MOMENT_ENDED', 'This Moment has ended.');
  const m = store.meta(row);
  if (!m.motion?.key) throw store.fail(404, 'MOMENT_NOT_FOUND', 'This Moment has no motion.');
  await store.updateMoment(row, { moment: { motion: null } });
  // Its file goes now, unless a review holds the Moment's files (a report still open): then it waits for the reviewer.
  // The frames kept for a check still to come go with the clip.
  const frameKeys = Array.isArray(m.motion.frame_keys) ? m.motion.frame_keys.filter(media.isMomentKey) : [];
  await store.removeFilesUnlessHeld(row, m.motion.bucket, [m.motion.key, ...frameKeys]).catch((error) => logger.warn('moments.motion_remove_failed', { error: error.message }));
}

const RECHECK_BATCH = 25;

/**
 * Housekeeping (jobs/momentsCleanup.js): the clips whose picture check couldn't run are checked again from their kept
 * frames. Passed: the clip shows to everyone who sees the photo. Flagged: it stays with its author only. Still no
 * answer: tried again next run, up to momentCheck.MAX_ATTEMPTS times. The frames go once it is decided. Answers how
 * many were decided.
 */
async function recheckUnchecked() {
  const store = momentStore();
  // Required when used: momentCheck requires momentStore, which requires this file.
  // eslint-disable-next-line global-require
  const momentCheck = require('../moments/momentCheck');
  // eslint-disable-next-line global-require
  const supabaseAdmin = require('../../config/supabaseAdmin');
  // A kept Moment's too after it ended: it and its clip stay, and one that ended before a run decided its clip left
  // the clip hidden from everyone but its author, and its frames in storage, for good.
  const { data, error } = await supabaseAdmin.from('Post').select(store.MOMENT_SELECT).eq('is_story', true)
    .is('archived_at', null).or(`story_expires_at.gt.${new Date().toISOString()},post_metadata->moment->>kept.eq.true`)
    .eq('post_metadata->moment->motion->>check', 'unchecked')
    .not('post_metadata->moment->motion->frame_keys', 'is', null)
    .order('created_at', { ascending: true }).limit(RECHECK_BATCH);
  if (error) throw new Error(`Failed to load unchecked motion: ${error.message}`);
  let decided = 0;
  for (const row of data || []) {
    const motion = store.meta(row).motion;
    const keys = Array.isArray(motion?.frame_keys) ? motion.frame_keys.filter(media.isMomentKey) : [];
    const attempts = (Number(motion?.check_attempts) || 1) + 1;
    let status = 'unchecked';
    try {
      const pictures = [];
      for (const frameKey of keys) pictures.push(await media.checkImage(await media.download(motion.bucket, frameKey)));
      if (pictures.length) {
        ({ status } = await momentCheck.checkPictures(pictures, { madeUpName: penName.isPenNameRow(row) }));
      }
    } catch (checkError) {
      logger.warn('moments.motion_recheck_failed', { momentId: row.id, error: checkError.message });
    }
    const settled = status === 'passed' || status === 'flagged';
    // Out of tries with no answer: the frames go, and the clip stays with its author only.
    const givenUp = !settled && attempts >= momentCheck.MAX_ATTEMPTS;
    const updated = await store.changeMoment(row, (now) => {
      // Only a clip still waiting for its answer: one another server's run decided meanwhile stays as decided. A run
      // that got no answer wrote "unchecked" over that pass, and with its frames gone the clip was never read again.
      if (now.motion?.key !== motion.key || now.motion.check !== 'unchecked') return null;
      const { frame_keys: _frames, ...rest } = now.motion;
      return { motion: { ...(settled || givenUp ? rest : now.motion), check: status, check_attempts: attempts } };
    }, { archived_at: null }).catch((changeError) => {
      logger.warn('moments.motion_recheck_not_kept', { momentId: row.id, error: changeError.message });
      return null;
    });
    if (updated && (settled || givenUp)) {
      await media.removeKeys(motion.bucket, keys).catch(() => {});
      if (settled) decided += 1;
    }
  }
  return decided;
}

/** The motion clip's stored key, for signing beside the photo's. */
function motionKeys(m) {
  return [m?.motion?.key].filter(media.isMomentKey);
}

/**
 * A Moment's `motion` as a switch-on reader gets it (CONTRACT 10b): a link only while its photo's link is given, and to
 * anyone but its author only once the clip's own picture check has passed (`own`: the reader wrote it).
 */
function motionOf(m, links, show, own = false) {
  const motion = m?.motion;
  if (!motion?.key) return null;
  if (!own && motion.check !== 'passed') return null;
  return { url: show ? links.get(motion.key) || null : null, duration_ms: motion.duration_ms ?? null };
}

module.exports = { upload, remove, recheckUnchecked, motionKeys, motionOf, MAX_BYTES, MAX_MS, TYPES };
