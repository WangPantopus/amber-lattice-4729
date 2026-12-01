'use strict';

// Pulse, reinvented, phase 2: voice and sound as media on a Moment (coord CONTRACT 7e): Voice Spark (the person's own
// voice with their exact words, timed), place sound (three seconds kept when the shot is held) and a voice whisper on a
// dot. They are media like a Moment's video: stored in the same private bucket, in the Moment's own folder (so the 7-day
// cleanup, Delete, Delete for good and a deleted account remove them with its picture, and a kept Moment keeps them),
// handed out as the same short signed links, only while the Moment's picture link is. Speech becomes words on the phone;
// the server keeps the words and their times as sent. Never under a made-up name: a voice tells who someone is.

const media = require('../moments/momentMedia');
const penName = require('../penName');
const { removeVideoMetadata, UnreadableVideoError } = require('../videoMetadata');
const logger = require('../../utils/logger');

const KINDS = ['voice', 'place', 'whisper'];
const MAX_MS = { voice: 60 * 1000, place: 3500, whisper: 3500 };
const MAX_BYTES = { voice: 2 * 1024 * 1024, place: 400 * 1024, whisper: 400 * 1024 };
const MP4_TYPES = ['audio/mp4', 'audio/x-m4a', 'audio/m4a'];
const WEB_TYPES = ['audio/webm', 'audio/ogg'];
const EXT = { 'audio/mp4': 'm4a', 'audio/x-m4a': 'm4a', 'audio/m4a': 'm4a', 'audio/webm': 'webm', 'audio/ogg': 'ogg' };
const MAX_WORDS = 200;
const TOLERANCE_MS = 500;

// Required when used: momentStore requires this file for its answers.
// eslint-disable-next-line global-require
const momentStore = () => require('../moments/momentStore');

function invalid(message) {
  return momentStore().fail(400, 'SOUND_INVALID', message);
}

/** The words a voice carries, as sent ([{ w, start_ms, end_ms }], in order), or throws SOUND_INVALID. */
function parseWords(raw, durationMs) {
  if (raw == null || raw === '') return null;
  let list;
  try { list = typeof raw === 'string' ? JSON.parse(raw) : raw; } catch { throw invalid('words must be a list.'); }
  if (!Array.isArray(list) || list.length > MAX_WORDS) throw invalid(`words holds at most ${MAX_WORDS} words.`);
  let last = 0;
  return list.map((entry, index) => {
    const w = typeof entry?.w === 'string' ? entry.w.trim().slice(0, 40) : '';
    const start = Math.round(Number(entry?.start_ms));
    const end = Math.round(Number(entry?.end_ms));
    if (!w || !Number.isFinite(start) || !Number.isFinite(end) || start < last - 1 || end < start || end > durationMs + TOLERANCE_MS) {
      throw invalid(`words[${index}] needs a word and its times, in order, inside the sound.`);
    }
    last = start;
    return { w, start_ms: start, end_ms: end };
  });
}

// A browser's sound must be what it says it is (LEAD-3): WebM starts 1A 45 DF A3, Ogg starts "OggS".
const MAGIC = { 'audio/webm': Buffer.from([0x1a, 0x45, 0xdf, 0xa3]), 'audio/ogg': Buffer.from('OggS', 'latin1') };

// A WebM cluster's id and its Timecode element's id (Matroska): a browser's recording is a run of clusters, each
// saying how far into the sound it starts (in milliseconds, the scale browsers write).
const WEBM_CLUSTER = Buffer.from([0x1f, 0x43, 0xb6, 0x75]);

/**
 * How long a browser's recording runs by what the file itself says, in ms, or null when it doesn't say: the start of
 * a WebM's last cluster, or an Ogg's last page (Opus counts 48,000 to the second). A recording runs at least that
 * long, so a sound sent as "3 seconds" that holds minutes is caught, though the web's formats carry no total length
 * the way an M4A does.
 */
function measuredMs(buffer, type) {
  // From the first mark to the last, so a recording whose marks don't start at zero is never read as longer than it is.
  let first = null;
  let last = null;
  const mark = (value) => {
    first = first === null ? value : Math.min(first, value);
    last = last === null ? value : Math.max(last, value);
  };
  if (type === 'audio/webm') {
    for (let at = buffer.indexOf(WEBM_CLUSTER); at >= 0; at = buffer.indexOf(WEBM_CLUSTER, at + 4)) {
      // The cluster's size (1 to 8 bytes, by its first byte's leading zeros), then its first element: Timecode (E7).
      const sizeAt = at + 4;
      if (sizeAt >= buffer.length) break;
      const lead = buffer[sizeAt];
      const width = lead === 0 ? 0 : Math.clz32(lead) - 23;
      const code = sizeAt + width;
      if (width < 1 || width > 8 || code + 2 > buffer.length || buffer[code] !== 0xe7) continue;
      const bytes = buffer[code + 1] & 0x7f;
      if (bytes < 1 || bytes > 8 || code + 2 + bytes > buffer.length) continue;
      let value = 0;
      for (let i = 0; i < bytes; i += 1) value = value * 256 + buffer[code + 2 + i];
      if (Number.isSafeInteger(value)) mark(value);
    }
  } else if (type === 'audio/ogg') {
    for (let at = buffer.indexOf('OggS', 0, 'latin1'); at >= 0 && at + 14 <= buffer.length; at = buffer.indexOf('OggS', at + 4, 'latin1')) {
      const granule = buffer.readBigInt64LE(at + 6);
      if (granule > 0n && granule < BigInt(Number.MAX_SAFE_INTEGER)) mark(Math.round(Number(granule) / 48));
    }
  }
  return last === null ? null : last - first;
}

/**
 * The sound's length: read from an MP4-family file where its header says one; otherwise, and for the web's formats, the
 * app's own measure, or the file's if longer.
 */
function lengthOf(file, type, sentMs) {
  if (MAGIC[type] && !file.buffer.subarray(0, MAGIC[type].length).equals(MAGIC[type])) {
    throw invalid('This sound is not the kind of file it says it is.');
  }
  if (MP4_TYPES.includes(type)) {
    let headerMs;
    try {
      headerMs = media.videoFacts(file.buffer).durationMs;
    } catch {
      throw invalid('This sound could not be read. Send an M4A file.');
    }
    // A browser records an MP4 in pieces, and its header, written before anything was recorded, says no length (0):
    // its length is then the app's own measure, below. Taken as 0, a voice's words were all refused as past its end.
    if (headerMs > 0) return headerMs;
  }
  const ms = Math.round(Number(sentMs));
  if (!Number.isFinite(ms) || ms <= 0) throw invalid('Send duration_ms with this sound.');
  return Math.max(ms, measuredMs(file.buffer, type) || 0);
}

/**
 * Takes what a sound file says about where and on what it was recorded out of its bytes, in place (a phone's M4A can
 * carry a place and the device; a WebM its title and tags), as a video's are before it is stored. The sound itself is
 * untouched. An Ogg has only its encoder's comments and is kept as sent. A file that can't be cleaned isn't stored.
 */
async function withoutMetadata(file, type) {
  if (type === 'audio/ogg') return;
  try {
    await removeVideoMetadata(file.buffer);
  } catch (error) {
    if (error instanceof UnreadableVideoError) throw invalid('This sound could not be read. Record it again.');
    throw error;
  }
}

/**
 * POST /moments/:id/sound — the author's voice, place sound or a dot's whisper on their own Moment (CONTRACT 7e).
 * Answers the Moment as its author reads it.
 */
async function upload(id, user, file, fields) {
  const store = momentStore();
  const row = await store.ownMoment(id, user.id);
  if (!row) throw store.fail(404, 'MOMENT_NOT_FOUND', 'This Moment could not be found.');
  if (store.momentState(row) === 'ended') throw store.fail(410, 'MOMENT_ENDED', 'This Moment has ended.');
  const m = store.meta(row);
  if (!['photo', 'video'].includes(m.kind)) throw invalid('Sound goes on a photo or a video.');
  // No sound under a made-up name (LEAD-3, told to the founder): a person's own voice tells who they are.
  if (penName.isPenNameRow(row)) throw store.fail(400, 'PEN_NAME_NO_SOUND', "A made-up name can't carry sound: a voice tells who you are.");
  const kind = String(fields.kind || '');
  if (!KINDS.includes(kind)) throw invalid('kind must be voice, place or whisper.');
  if (!file?.buffer?.length) throw invalid('Send the sound as "file".');
  const type = String(file.mimetype || '').toLowerCase().split(';')[0];
  if (![...MP4_TYPES, ...WEB_TYPES].includes(type)) throw invalid('Send the sound as M4A (or WebM or Ogg from a browser).');
  if (file.buffer.length > MAX_BYTES[kind]) throw store.fail(413, 'MEDIA_TOO_LARGE', 'This sound is too large to post.');
  const durationMs = lengthOf(file, type, fields.duration_ms);
  if (durationMs > MAX_MS[kind] + TOLERANCE_MS) {
    throw invalid(kind === 'voice' ? 'A voice can be up to a minute.' : 'This sound can be up to three seconds.');
  }
  const dotId = kind === 'whisper' ? String(fields.dot || '') : null;
  if (kind === 'whisper' && !(m.dots || []).some((dot) => dot.id === dotId && dot.kind === 'whisper')) {
    throw invalid('Send the id of a whisper dot on this Moment.');
  }
  const words = kind === 'voice' ? parseWords(fields.words, durationMs) : null;
  await withoutMetadata(file, type);
  const bucket = await media.privateBucket(m.media?.bucket);
  const key = media.keyFor(media.folderOwner(row), row.id, kind === 'whisper' ? `whisper-${dotId.replace(/[^a-z0-9]/g, '')}` : `sound-${kind}`,
    media.sha256(file.buffer), EXT[type]);
  await media.put(bucket, key, file.buffer, type);
  const stored = { key, bucket, content_type: type, duration_ms: durationMs };
  // Worked out from the Moment as it is when written, so sounds sent at the same moment keep each other (LEAD-3).
  const updated = await store.changeMoment(row, (now) => (kind === 'whisper'
    ? { whispers: { ...(now.whispers || {}), [dotId]: stored } }
    : { sound: { ...stored, kind, words, cleaned: String(fields.cleaned) === 'true' } }), { archived_at: null });
  if (!updated) {
    // Deleted meanwhile: Delete had already cleared the Moment's folder and nothing looks there again, so the file just
    // stored goes now (it stayed in storage for good). Never a file the Moment already held (the same sound sent
    // again), and never while a review holds its files.
    if (!soundKeys(m).includes(key)) {
      await store.removeFilesUnlessHeld(row, bucket, [key])
        .catch((error) => logger.warn('moments.sound_orphan_left', { momentId: id, error: error.message }));
    }
    throw store.fail(410, 'MOMENT_ENDED', 'This Moment has ended.');
  }
  // The sound it replaced, if any, stays in the folder until the Moment's files go (as every file there does).
  logger.info('moments.sound_added', { momentId: id, kind, duration_ms: durationMs, words: words?.length || 0 });
  return updated;
}

/** DELETE /moments/:id/sound?kind= — the author takes a voice or place sound off; its file goes now. */
async function remove(id, user, kind) {
  const store = momentStore();
  const row = await store.ownMoment(id, user.id);
  if (!row) throw store.fail(404, 'MOMENT_NOT_FOUND', 'This Moment could not be found.');
  // Only while it hasn't ended, as its motion is (an ended Moment is changed by nothing but Delete).
  if (store.momentState(row) === 'ended') throw store.fail(410, 'MOMENT_ENDED', 'This Moment has ended.');
  const m = store.meta(row);
  if (!['voice', 'place'].includes(kind) || m.sound?.kind !== kind) throw store.fail(404, 'MOMENT_NOT_FOUND', 'This sound could not be found.');
  await store.updateMoment(row, { moment: { sound: null } });
  // Its file goes now, unless a review holds the Moment's files (a report still open): then it waits for the reviewer.
  await store.removeFilesUnlessHeld(row, m.sound.bucket, [m.sound.key]).catch((error) => logger.warn('moments.sound_remove_failed', { error: error.message }));
}

/** Every stored key of a Moment's sound and whispers, for signing alongside its picture. */
function soundKeys(m) {
  return [m?.sound?.key, ...Object.values(m?.whispers || {}).map((whisper) => whisper?.key)].filter(media.isMomentKey);
}

/** A Moment's `sound` as a reader gets it (CONTRACT 7e): a link only while its picture's link is given. */
function soundOf(m, links, show) {
  const sound = m?.sound;
  if (!sound) return null;
  return {
    kind: sound.kind,
    url: show ? links.get(sound.key) || null : null,
    duration_ms: sound.duration_ms ?? null,
    words: Array.isArray(sound.words) ? sound.words : null,
    cleaned: Boolean(sound.cleaned),
  };
}

// Today's longest caption (routes/moments.js), for a Voice Spark's first words (CONTRACT 7e).
const CAPTION_MAX = 100;

/**
 * A Voice Spark's caption for a reader with the switch off, and so the 2.1.6 apps (CONTRACT 7e): its words joined by
 * spaces, cut at a word to today's 100 characters ("…" last when cut); null when it carries no voice with words. Only
 * where its author typed no caption (the caller's rule: a typed one always wins). Nothing is stored.
 */
function wordsCaption(m) {
  const words = m?.sound?.kind === 'voice' && Array.isArray(m.sound.words) ? m.sound.words : null;
  const text = (words || []).map((word) => String(word?.w ?? '').trim()).filter(Boolean).join(' ').replace(/\s+/g, ' ');
  if (!text) return null;
  if (text.length <= CAPTION_MAX) return text;
  const cut = text.slice(0, CAPTION_MAX - 1);
  const space = cut.lastIndexOf(' ');
  return `${(space > 0 ? cut.slice(0, space) : cut).trimEnd()}…`;
}

/**
 * A short voice file checked as a whisper's is (type, first bytes, length up to 3.5 s, size): { type, ext, durationMs }.
 * For a voice bubble pinned on a picture (CONTRACT 8b).
 */
function checkShortVoice(file, sentMs) {
  if (!file?.buffer?.length) throw invalid('Send the sound as "file".');
  const type = String(file.mimetype || '').toLowerCase().split(';')[0];
  if (![...MP4_TYPES, ...WEB_TYPES].includes(type)) throw invalid('Send the sound as M4A (or WebM or Ogg from a browser).');
  if (file.buffer.length > MAX_BYTES.whisper) throw momentStore().fail(413, 'MEDIA_TOO_LARGE', 'This sound is too large to post.');
  const durationMs = lengthOf(file, type, sentMs);
  if (durationMs > MAX_MS.whisper + TOLERANCE_MS) throw invalid('This sound can be up to three seconds.');
  return { type, ext: EXT[type], durationMs };
}

/** checkShortVoice, and the file's metadata taken out of its bytes (in place) before the caller stores it. */
async function cleanShortVoice(file, sentMs) {
  const facts = checkShortVoice(file, sentMs);
  await withoutMetadata(file, facts.type);
  return facts;
}

module.exports = { upload, remove, soundKeys, soundOf, wordsCaption, checkShortVoice, cleanShortVoice, measuredMs, KINDS, MAX_BYTES };
