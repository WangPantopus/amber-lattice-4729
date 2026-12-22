/**
 * A Christmas card's own photo (and, once voice ships, its voice greeting): memories plan 2026-11-02 step 3 and its
 * contract (sections 2-4, 7, 10-12), behind the launch key `holiday_card_memories`.
 *
 * Stored the chat-files way (founder, November 2): one private `File` row per item (file_context holiday_card_media)
 * and one private S3 object under a key that names no one (holiday-card-media/<time>_<random>.<ext>). The bytes come
 * only through API routes that check the reader on every request, answered private and no-store; a file id never grants
 * anything by itself. A photo is stored once, as the server made it: upright, at most 2400 px on its long side, a JPEG
 * with every piece of metadata removed. The original is never stored. (1600 px until November 16, when the founder chose
 * the larger copy so an opened photo stays sharp when it's enlarged; photos stored before then keep their size.)
 *
 * A Live Photo (founder, November 16) is that photo plus its few seconds of video, a third kind of item (`live`): an MP4
 * or QuickTime clip of at most 10 seconds and 15 MiB, stored as it came with its location, camera and title tags blanked
 * (services/videoMetadata, the cleaner posts and chats use; nothing is re-encoded). It goes on a card only beside its
 * photo, is read by the same routes and the same readers, and is covered whenever the photo is.
 *
 * Which card an item belongs to is server-written in two places: the card's private stored copy (MailObject
 * body.payload.media, beside the note and the signature, so a sealed card shows nothing of it) and the File row's
 * metadata.mail_id, written before the card is stored, so a media route checks the piece and the file together without
 * reading the stored copy. Never logged: file names, keys as links, descriptions.
 *
 * On a list (the card round of November 28, 2026) one file goes on every card of the list: metadata.mail_ids holds
 * each card's id and mail_id the first of them. Only a list writes mail_ids, and it marks the file as a list's. Such a
 * file can go on more cards only in a list that includes a card it is already on (the same list sent again, the rest
 * of it, or one address corrected), never on a card or a list of its own. Every route that reads or removes a file
 * reads both fields, whatever the switch says, so a list's cards keep their photo and voice once it is off.
 */
const crypto = require('crypto');
const { pipeline } = require('stream/promises');
const sharp = require('sharp');
const supabaseAdmin = require('../config/supabaseAdmin');
const { S3_BUCKET, CARD_MEDIA_BUCKET, S3_STORAGE_NAMESPACE } = require('../config/aws');
const s3 = require('./s3Service');
const { removePhotoMetadata } = require('./photoMetadata');
const { UnreadableVideoError, removeVideoMetadata } = require('./videoMetadata');
const holidayCards = require('./holidayCards');
const mailObjects = require('./mailObjectStorage');
const { areLaunchFeaturesEnabled, cardImprovementsOn } = require('../utils/featureFlags');
const logger = require('../utils/logger');

const CONTEXT = 'holiday_card_media';
const STORAGE_CONTRACT = 'holiday_card_media_v1';
const PREFIX = 'holiday-card-media/';
const MiB = 1024 * 1024;
const PHOTO = { max_bytes: 10 * MiB, long_side: 2400 };
const VOICE = { max_bytes: 5 * MiB, max_seconds: 60 };
const LIVE = { max_bytes: 15 * MiB, max_seconds: 10 };
const ALT_LIMIT = 200;
// A reference can be sent for 72 hours, only by its uploader; cleanup removes what no card took after seven days.
const DRAFT_MS = 72 * 60 * 60 * 1000;
const PHOTO_QUALITY = 80;
// A phone's 48-megapixel photo fits; anything larger is refused before it's decoded (a HEIC has its own cap).
const MAX_INPUT_PIXELS = 64 * 1024 * 1024;
// Voice ships with the founder's no-converter choice (contract section 3, November 3): AAC-LC in MP4, checked by
// services/cardVoice. Its controls follow the launch key like the photo's.
const VOICE_SHIPPED = true;

// Where a stored item is: the bucket its row recorded at upload (CARD_MEDIA_BUCKET, or S3_BUCKET before it was set).
const bucketOf = (file) => file?.metadata?.storage_bucket || S3_BUCKET;

const FILE_SELECT = 'id, user_id, file_path, file_size, mime_type, file_context, is_deleted, created_at, metadata';
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Photos (and voices) on cards can be added: `mailbox` and `holiday_card_memories`. */
const memoriesOn = () => areLaunchFeaturesEnabled(['mailbox', 'holiday_card_memories']);
const voiceOn = () => VOICE_SHIPPED && memoriesOn();

/** What GET /api/mailbox/cards says the controls can do now (contract section 4). */
function controls() {
  return {
    photo: { usable: memoriesOn(), max_bytes: PHOTO.max_bytes, long_side: PHOTO.long_side,
      // A Live Photo's moving part can ride beside the photo (kind `live`); apps that don't know it send the still.
      live: { usable: memoriesOn(), max_bytes: LIVE.max_bytes, max_seconds: LIVE.max_seconds } },
    voice: { usable: voiceOn(), max_seconds: VOICE.max_seconds, max_bytes: VOICE.max_bytes },
  };
}

const refusal = (status, code, error) => Object.assign(new Error(error), { status, code, refusal: true });

// ---- The photo ----

const PHOTO_UNREADABLE = 'We couldn’t read this photo. Try another one, or save it as a JPEG first.';
const photoUnreadable = () => refusal(415, 'CARD_PHOTO_UNREADABLE', PHOTO_UNREADABLE);
const photoNotStill = () => refusal(415, 'CARD_PHOTO_NOT_STILL', 'Choose a photo. Videos and moving pictures can’t go on a card.');
const photoTooLarge = () => refusal(413, 'CARD_PHOTO_TOO_LARGE', 'This photo is too large. Choose a smaller copy.');

// The brands an MP4 or QuickTime file names in its first box: a video sent as a photo is "not a still", not unreadable.
const STILL_BRANDS = new Set(['heic', 'heix', 'heim', 'heis', 'hevc', 'hevx', 'mif1', 'msf1', 'avif', 'avis']);
function looksLikeVideo(buffer, declared) {
  if (String(declared || '').startsWith('video/')) return true;
  if (!Buffer.isBuffer(buffer) || buffer.length < 12 || buffer.toString('latin1', 4, 8) !== 'ftyp') return false;
  return !STILL_BRANDS.has(buffer.toString('latin1', 8, 12).trim());
}

// What a camera, a phone or a screenshot makes. A drawing (SVG) is none: it takes as long to render as its text asks for.
const PHOTO_FORMATS = new Set(['jpeg', 'png', 'webp', 'heif', 'gif', 'tiff']);
// The longest one photo may take to be made ready, with every other card's photo waiting behind it: far more than the
// largest one from a phone needs on a busy server.
const PHOTO_SECONDS = 45;
// One photo is decoded at a time: a large one takes a few hundred MB while it's read.
let photoQueue = Promise.resolve();
function oneAtATime(work) {
  const run = photoQueue.then(work, work);
  photoQueue = run.catch(() => {});
  return run;
}

/**
 * The photo as a card keeps it, from what the bytes are (never what the upload says they are): { buffer, width, height },
 * a JPEG turned upright by its orientation, at most 2400 px on its long side, in sRGB and with no metadata. An iPhone's
 * HEIC is decoded on the server (photoMetadata, #3166). Throws the contract's refusals: unreadable, not a still (video
 * or animated), too large.
 */
async function cardPhoto(buffer, declared) {
  return oneAtATime(async () => {
    let info;
    try {
      info = await sharp(buffer, { limitInputPixels: MAX_INPUT_PIXELS }).metadata();
    } catch (error) {
      if (/pixel limit/i.test(error.message)) throw photoTooLarge();
      throw looksLikeVideo(buffer, declared) ? photoNotStill() : photoUnreadable();
    }
    if (!PHOTO_FORMATS.has(info.format)) throw photoUnreadable();
    if ((info.pages || 1) > 1) throw photoNotStill();
    let source = buffer;
    if (info.format === 'heif' && info.compression === 'hevc') {
      try {
        source = (await removePhotoMetadata(buffer)).buffer;
      } catch (error) {
        throw error.code === 'PHOTO_TOO_LARGE' ? photoTooLarge() : photoUnreadable();
      }
    }
    try {
      // No withMetadata: sharp writes no EXIF, GPS, XMP or colour profile and converts to sRGB. A transparent PNG lies on
      // white, as a print would.
      const { data, info: out } = await sharp(source, { limitInputPixels: MAX_INPUT_PIXELS })
        .rotate()
        .resize(PHOTO.long_side, PHOTO.long_side, { fit: 'inside', withoutEnlargement: true })
        .flatten({ background: '#ffffff' })
        .jpeg({ quality: PHOTO_QUALITY, mozjpeg: true })
        .timeout({ seconds: PHOTO_SECONDS })
        .toBuffer({ resolveWithObject: true });
      return { buffer: data, width: out.width, height: out.height };
    } catch (error) {
      if (/pixel limit/i.test(error.message)) throw photoTooLarge();
      throw photoUnreadable();
    }
  });
}

// ---- A Live Photo's moving part ----

const LIVE_STILL = 'Your card can still go with the photo as a still.';
const liveUnreadable = () => refusal(415, 'CARD_LIVE_UNREADABLE', `We couldn’t read this Live Photo’s moving part. ${LIVE_STILL}`);
const liveTooLong = () => refusal(413, 'CARD_LIVE_TOO_LONG',
  `Only a Live Photo’s few seconds can go on a card, not a longer video. ${LIVE_STILL}`);
const liveTooLarge = () => refusal(413, 'CARD_LIVE_TOO_LARGE', `This Live Photo’s moving part is too large. ${LIVE_STILL}`);

/** One box of an MP4 or QuickTime file at `at`: { type, start (of its content), end }, or null when it doesn't fit. */
function movieBox(buffer, at, limit) {
  if (at + 8 > limit) return null;
  let size = buffer.readUInt32BE(at);
  let header = 8;
  if (size === 1) {
    if (at + 16 > limit) return null;
    const large = buffer.readBigUInt64BE(at + 8);
    if (large > BigInt(Number.MAX_SAFE_INTEGER)) return null;
    size = Number(large);
    header = 16;
  } else if (size === 0) size = limit - at;
  if (size < header || at + size > limit) return null;
  return { type: buffer.toString('latin1', at + 4, at + 8), start: at + header, end: at + size };
}

/** How long a movie says it is, in milliseconds, from its movie header (moov > mvhd); 0 when it can't be read. */
function movieDurationMs(buffer) {
  const find = (type, from, to) => {
    for (let at = from, guard = 0; at < to && guard < 10000; guard += 1) {
      const box = movieBox(buffer, at, to);
      if (!box) return null;
      if (box.type === type) return box;
      at = box.end;
    }
    return null;
  };
  const moov = find('moov', 0, buffer.length);
  const mvhd = moov && find('mvhd', moov.start, moov.end);
  if (!mvhd || mvhd.end - mvhd.start < 20) return 0;
  const version = buffer.readUInt8(mvhd.start);
  if (version === 1) {
    if (mvhd.end - mvhd.start < 32) return 0;
    const scale = buffer.readUInt32BE(mvhd.start + 20);
    const length = buffer.readBigUInt64BE(mvhd.start + 24);
    return scale > 0 && length < BigInt(Number.MAX_SAFE_INTEGER) ? Math.round((Number(length) / scale) * 1000) : 0;
  }
  const scale = buffer.readUInt32BE(mvhd.start + 12);
  return scale > 0 ? Math.round((buffer.readUInt32BE(mvhd.start + 16) / scale) * 1000) : 0;
}

/**
 * A Live Photo's moving part as a card keeps it, from what the bytes are: the same MP4 or QuickTime clip with its
 * location, camera and title tags blanked in place, never re-encoded. { buffer, durationMs, mimeType, ext }, or throws
 * the refusals: unreadable (not such a clip, or one that can't be cleaned), too long (a video, not a Live Photo's few
 * seconds).
 */
async function cardLive(buffer) {
  if (!Buffer.isBuffer(buffer) || buffer.length < 16 || buffer.toString('latin1', 4, 8) !== 'ftyp') throw liveUnreadable();
  const brand = buffer.toString('latin1', 8, 12);
  if (STILL_BRANDS.has(brand.trim())) throw liveUnreadable();
  try {
    await removeVideoMetadata(buffer);
  } catch (error) {
    if (error instanceof UnreadableVideoError) throw liveUnreadable();
    throw error;
  }
  const durationMs = movieDurationMs(buffer);
  if (!durationMs) throw liveUnreadable();
  if (durationMs > LIVE.max_seconds * 1000) throw liveTooLong();
  const quicktime = brand.startsWith('qt');
  return { buffer, durationMs, mimeType: quicktime ? 'video/quicktime' : 'video/mp4', ext: quicktime ? 'mov' : 'mp4' };
}

// ---- Storing an upload ----

const sha256 = (buffer) => crypto.createHash('sha256').update(buffer).digest('hex');

/** An item as the apps read it (contract MediaRef): never a storage address. */
function mediaRef(file, alt = null) {
  const meta = file?.metadata || {};
  const base = { file_id: file.id, kind: meta.kind, mime_type: file.mime_type, size: Number(file.file_size) };
  if (meta.kind === 'voice' || meta.kind === 'live') return { ...base, duration_ms: Number(meta.duration_ms) || 0 };
  return { ...base, width: Number(meta.width) || null, height: Number(meta.height) || null, alt: alt || null };
}

/** Until when an upload can be sent (ISO). */
const expiresAt = (file) => new Date(Date.parse(file.created_at) + DRAFT_MS).toISOString();

/**
 * Stores one prepared item privately for its uploader: the S3 object, then its File row. { file } or throws
 * CARD_MEDIA_UNAVAILABLE (503; nothing kept).
 */
async function storeUpload({ userId, kind, buffer, mimeType, facts, ext: clipExt = null }) {
  const id = crypto.randomUUID();
  const ext = { voice: 'm4a', live: clipExt === 'mov' ? 'mov' : 'mp4' }[kind] || 'jpg';
  const key = `${PREFIX}${Date.now()}_${crypto.randomBytes(16).toString('hex')}.${ext}`;
  const digest = sha256(buffer);
  try {
    await s3.uploadToS3(buffer, key, mimeType, { 'pantopus-file-id': id, 'pantopus-sha256': digest },
      { contentLength: buffer.length, bucket: CARD_MEDIA_BUCKET });
  } catch (error) {
    logger.warn('Card media not stored', { fileId: id, error: error.message });
    throw refusal(503, 'CARD_MEDIA_UNAVAILABLE', 'Couldn’t add it just now. Try again in a moment.');
  }
  const row = {
    id,
    user_id: userId,
    // Stamped by this server's clock, the one its 72 hours are counted by when it is sent (checkRefs), rather than
    // left to the database's default: the two are the same moment in use, and one clock in a test on another date.
    created_at: new Date().toISOString(),
    filename: key.slice(PREFIX.length),
    // Never the name it had on the phone.
    original_filename: { voice: 'card-voice.m4a', live: `card-live.${ext}` }[kind] || 'card-photo.jpg',
    file_path: key,
    file_url: `/api/mailbox/cards/media/${id}`,
    file_size: buffer.length,
    mime_type: mimeType,
    file_extension: ext,
    file_type: 'mailbox_attachment',
    visibility: 'private',
    file_context: CONTEXT,
    processing_status: 'completed',
    metadata: {
      storage_contract: STORAGE_CONTRACT, storage_bucket: CARD_MEDIA_BUCKET, storage_namespace: S3_STORAGE_NAMESPACE,
      storage_key: key, kind, sha256: digest, ...facts,
    },
  };
  const { data, error } = await supabaseAdmin.from('File').insert(row).select(FILE_SELECT).single();
  if (error || !data) {
    await s3.deleteFromS3(key, CARD_MEDIA_BUCKET);
    logger.warn('Card media row not stored', { fileId: id, error: error?.message || null });
    throw refusal(503, 'CARD_MEDIA_UNAVAILABLE', 'Couldn’t add it just now. Try again in a moment.');
  }
  return { file: data };
}

// ---- Sending: checking and binding the references ----

/** A photo's description as kept: spaces folded, trimmed; '' for none. */
const cleanAlt = (raw) => (typeof raw === 'string' ? raw.replace(/\s+/g, ' ').trim() : '');

/**
 * What a card's digest counts of its photo and voice, from the send itself (before any check): the ids and the photo's
 * description. Null for a card without them, so its digest is what it always was.
 */
function digestMedia({ photo = null, photo_alt: alt = null, voice = null, photo_live: live = null } = {}) {
  if (!photo && !voice && !live) return null;
  return { photo: photo ? [String(photo).toLowerCase(), cleanAlt(alt) || null] : null, voice: voice ? String(voice).toLowerCase() : null,
    // Only on a card that has one, so every other card's digest is what it always was.
    ...(live ? { live: String(live).toLowerCase() } : {}) };
}

// What each kind is called to the sender.
const KIND_WORDS = { photo: 'photo', voice: 'voice greeting', live: 'Live Photo' };
const mediaExpired = (kind) => refusal(410, 'CARD_MEDIA_EXPIRED',
  `Add the ${KIND_WORDS[kind] || 'photo'} again: this one can’t be sent any more.`);

/** Every card this file is tied to: one card's `mail_id`, and on a list each of its cards (`mail_ids`). */
function boundMailIds(file) {
  const meta = file?.metadata || {};
  const list = Array.isArray(meta.mail_ids) ? meta.mail_ids : [];
  return [...new Set([meta.mail_id, ...list].filter((id) => typeof id === 'string' && id).map(String))];
}
/** Whether a list tied this file (bindList writes `mail_ids`, even for one card). */
const tiedByList = (file) => Array.isArray(file?.metadata?.mail_ids);

/**
 * Whether a file that is already tied can go on this send: on one card (`rowId`) only when it is that card's; on a
 * list (`listRowIds`, every card of the request) when the list includes a card the file is already on, so the same
 * list can be sent again, its rest sent, or a refused address corrected under a new request ID. A file a single card
 * took goes on a list only when the list is that one card.
 */
function tiedHere(file, { rowId = null, listRowIds = null }) {
  const bound = boundMailIds(file);
  if (!listRowIds) return Boolean(rowId) && bound.includes(String(rowId));
  const ids = listRowIds.map(String);
  return tiedByList(file) ? ids.some((id) => bound.includes(id)) : ids.length > 0 && ids.every((id) => bound.includes(id));
}

/**
 * The references a send gives ({ photo, photo_alt, voice }), checked for this sender and this card (`rowId`, the card's
 * id from its request) or this list (`listRowIds`, the ids of all its cards): their own uploads, of the right kind,
 * within their 72 hours, not on another card (tiedHere), and within the limits again. Answers
 * { media: { photo, voice } | null, files } or throws a refusal ({ status, code }).
 */
async function checkRefs(
  senderId,
  { photo = null, photo_alt: rawAlt = null, voice = null, photo_live: live = null } = {},
  { rowId = null, listRowIds = null, now = new Date() } = {},
) {
  if (!photo && !voice && !live) return { media: null, files: [] };
  if (!memoriesOn()) {
    throw refusal(403, 'CARD_MEDIA_OFF', 'Photos on cards aren’t open yet. Remove it to send your card.');
  }
  if (voice && !voiceOn()) {
    throw refusal(403, 'CARD_MEDIA_OFF', 'Voice greetings on cards aren’t open yet. Remove it to send your card.');
  }
  const alt = cleanAlt(rawAlt);
  if ([...alt].length > ALT_LIMIT) {
    throw refusal(400, 'CARD_PHOTO_ALT_TOO_LONG', `Keep the photo’s description to ${ALT_LIMIT} letters.`);
  }
  // A Live Photo's moving part goes only beside its photo.
  if (live && !photo) throw refusal(400, 'CARD_LIVE_NEEDS_PHOTO', 'Add the photo again: its moving part can’t go without it.');
  const wanted = [photo && { id: String(photo), kind: 'photo' }, voice && { id: String(voice), kind: 'voice' },
    live && { id: String(live), kind: 'live' }].filter(Boolean);
  if (wanted.some((item) => !UUID.test(item.id))) throw mediaExpired(wanted.find((i) => !UUID.test(i.id)).kind);
  const { data, error } = await supabaseAdmin.from('File').select(FILE_SELECT).in('id', wanted.map((item) => item.id));
  if (error) throw new Error(error.message);
  const byId = new Map((data || []).map((file) => [String(file.id).toLowerCase(), file]));
  const files = [];
  for (const item of wanted) {
    const file = byId.get(item.id.toLowerCase());
    if (!file || file.is_deleted || file.file_context !== CONTEXT || file.metadata?.kind !== item.kind) throw mediaExpired(item.kind);
    if (String(file.user_id) !== String(senderId)) {
      throw refusal(403, 'CARD_MEDIA_NOT_YOURS', `This ${KIND_WORDS[item.kind]} was added by someone else. Add your own.`);
    }
    const tied = boundMailIds(file).length > 0;
    if (tied && !tiedHere(file, { rowId, listRowIds })) throw mediaExpired(item.kind);
    if (!tied && Date.parse(file.created_at) + DRAFT_MS <= now.getTime()) throw mediaExpired(item.kind);
    // Checked again at send: what is stored is within the limits.
    const meta = file.metadata || {};
    const within = (limit) => Number(file.file_size) <= limit.max_bytes && Number(meta.duration_ms) <= limit.max_seconds * 1000;
    const fits = item.kind === 'photo'
      ? Number(file.file_size) <= PHOTO.max_bytes && Math.max(Number(meta.width), Number(meta.height)) <= PHOTO.long_side
      : within(item.kind === 'live' ? LIVE : VOICE);
    if (!fits) throw mediaExpired(item.kind);
    files.push(file);
  }
  const fileOf = (kind) => files.find((file) => file.metadata.kind === kind) || null;
  return {
    media: {
      photo: fileOf('photo') ? mediaRef(fileOf('photo'), alt || null) : null,
      voice: fileOf('voice') ? mediaRef(fileOf('voice')) : null,
      // Only on a card that has one: every other card's stored copy is what it always was.
      ...(fileOf('live') ? { live: mediaRef(fileOf('live')) } : {}),
    },
    files,
  };
}

/**
 * Ties the checked files to the card `mailId` before the card is stored, so every media route can check the piece and
 * the file together. A file another card took meanwhile refuses the send (CARD_MEDIA_EXPIRED). Throws on a write failure.
 */
async function bind(mailId, files) {
  for (const file of files) {
    if (boundMailIds(file).includes(String(mailId))) continue;
    const { data, error } = await supabaseAdmin.from('File')
      .update({ metadata: { ...file.metadata, mail_id: mailId }, updated_at: new Date().toISOString() })
      .eq('id', file.id).eq('is_deleted', false).is('metadata->>mail_id', null)
      .select('id');
    if (error) throw new Error(error.message);
    if (!data?.length) throw mediaExpired(file.metadata?.kind || 'photo');
    // Kept on the row in hand too, so a second try of the same card's send finds its own tie (routes/mailbox storeCard).
    file.metadata = { ...file.metadata, mail_id: mailId };
  }
}

// A file's row as the list writes below read it: `updated_at` is what each write is conditional on.
const TIE_SELECT = `${FILE_SELECT}, updated_at`;
const TIE_TRIES = 4;
// The file's ties with `ids` written in place of the ones it has: none leaves it an upload no card took.
function tiedTo(file, ids) {
  const { mail_id: _one, mail_ids: _all, ...meta } = file.metadata || {};
  return ids.length ? { ...meta, mail_id: ids[0], mail_ids: ids } : meta;
}
// One conditional write of a file's ties: only if nothing wrote the row since it was read. Answers whether it landed.
async function writeTies(file, ids) {
  let write = supabaseAdmin.from('File')
    .update({ metadata: tiedTo(file, ids), updated_at: new Date().toISOString() })
    .eq('id', file.id).eq('is_deleted', false);
  write = file.updated_at ? write.eq('updated_at', file.updated_at) : write.is('updated_at', null);
  const { data, error } = await write.select('id');
  if (error) throw new Error(error.message);
  return Boolean(data?.length);
}
async function fileForTies(fileId) {
  const { data, error } = await supabaseAdmin.from('File').select(TIE_SELECT).eq('id', fileId).maybeSingle();
  if (error) throw new Error(error.message);
  return data && !data.is_deleted && data.file_context === CONTEXT ? data : null;
}

/**
 * Ties the checked files to the cards of a list that are about to be stored (`mailIds`), before any is stored: a file
 * no card took becomes the list's, and one the list already has gains the cards it lacks. `listRowIds` is every card of
 * the request, to check again that the list may take the file (tiedHere), as another send can take it meanwhile: that
 * refuses the list (CARD_MEDIA_EXPIRED). Each write is conditional on the row as read, so two sends of a list at once
 * never lose each other's cards. Throws on a write failure.
 */
async function bindList(mailIds, files, { listRowIds = mailIds } = {}) {
  const ids = [...new Set(mailIds.filter(Boolean).map(String))];
  if (!ids.length) return;
  for (const { id: fileId, metadata } of files) {
    let landed = false;
    for (let attempt = 0; attempt < TIE_TRIES && !landed; attempt += 1) {
      const file = await fileForTies(fileId);
      if (!file) throw mediaExpired(metadata?.kind || 'photo');
      const bound = boundMailIds(file);
      if (bound.length && !tiedHere(file, { listRowIds })) throw mediaExpired(metadata?.kind || 'photo');
      if (tiedByList(file) && ids.every((id) => bound.includes(id))) landed = true;
      else landed = await writeTies(file, [...new Set([...bound, ...ids])]);
    }
    if (!landed) throw new Error('card media not tied to the list');
  }
}

/** Unties files from a card that was never stored (best effort): the draft can send them again. */
async function unbind(mailId, files) {
  for (const file of files) {
    try {
      const { data: card } = await supabaseAdmin.from('Mail').select('id').eq('id', mailId).maybeSingle();
      if (card) return;
      if (tiedByList(file)) await unbindList([mailId], [file]);
      else {
        await supabaseAdmin.from('File')
          .update({ metadata: { ...file.metadata, mail_id: undefined }, updated_at: new Date().toISOString() })
          .eq('id', file.id).eq('metadata->>mail_id', mailId);
      }
    } catch (error) {
      logger.warn('Card media not untied', { fileId: file.id, error: error.message });
    }
  }
}

/**
 * Unties files from the cards of a list that were never stored (best effort), leaving them on the cards that were: a
 * file left on no card is an upload again, and the draft can send it. A card that is stored keeps its tie.
 */
async function unbindList(mailIds, files) {
  const ids = [...new Set(mailIds.filter(Boolean).map(String))];
  if (!ids.length || !files.length) return;
  try {
    const { data: stored, error } = await supabaseAdmin.from('Mail').select('id').in('id', ids);
    if (error) throw new Error(error.message);
    const kept = new Set((stored || []).map((card) => String(card.id)));
    const gone = new Set(ids.filter((id) => !kept.has(id)));
    if (!gone.size) return;
    for (const { id: fileId } of files) {
      for (let attempt = 0, landed = false; attempt < TIE_TRIES && !landed; attempt += 1) {
        const file = await fileForTies(fileId);
        const bound = boundMailIds(file);
        if (!file || !bound.some((id) => gone.has(id))) break;
        landed = await writeTies(file, bound.filter((id) => !gone.has(id)));
      }
    }
  } catch (error) {
    logger.warn('Card media not untied from a list', { error: error.message });
  }
}

// ---- Reading ----

/** A file of `mailId`'s card: its own row when it's tied to that card, else null. */
async function boundFile(fileId, mailId) {
  if (!UUID.test(String(fileId || ''))) return null;
  const { data, error } = await supabaseAdmin.from('File').select(FILE_SELECT).eq('id', fileId).maybeSingle();
  if (error) throw new Error(error.message);
  if (!data || data.is_deleted || data.file_context !== CONTEXT) return null;
  if (!boundMailIds(data).includes(String(mailId))) return null;
  return data;
}

/** An upload of this person's (for their own preview), else null. */
async function ownFile(fileId, userId) {
  if (!UUID.test(String(fileId || ''))) return null;
  const { data, error } = await supabaseAdmin.from('File').select(FILE_SELECT).eq('id', fileId).maybeSingle();
  if (error) throw new Error(error.message);
  if (!data || data.is_deleted || data.file_context !== CONTEXT || String(data.user_id) !== String(userId)) return null;
  return data;
}

/**
 * Whether the photo on a card from `senderId` stays covered for `readerId` (contract section 10): yes unless the reader
 * is the sender or their connection now. Covered when it can't be told.
 */
async function photoCovered(readerId, senderId) {
  if (!readerId || !senderId) return true;
  if (String(readerId) === String(senderId)) return false;
  const { data, error } = await supabaseAdmin.from('Relationship').select('id').eq('status', 'accepted')
    .or(`and(requester_id.eq.${readerId},addressee_id.eq.${senderId}),and(requester_id.eq.${senderId},addressee_id.eq.${readerId})`)
    .limit(1);
  if (error) {
    logger.warn('Card photo cover not decided', { error: error.message });
    return true;
  }
  return !data?.length;
}

// ---- A photo card's photo in lists, on the mantel and in Sent rows (the card round; founder, November 29) ----

// The small copy they draw (`?size=small` on the card-media routes): the stored photo made at most 640 px on its long
// side as it is read, never stored, so it is wherever the photo is and nowhere else.
const SMALL = { long_side: 640, quality: 80 };

/**
 * Whether the person a photo card went to uncovered its photo on the table (their tap on "Photo from {name}. Tap to
 * show."): the server's own mark on the card (noteUncovered), which no read shows (mailPiece.present).
 */
const photoUncovered = (mail) => mail?.mail_extracted?.card?.photo_uncovered === true;

/**
 * Remembers that the person a photo card went to uncovered its photo, as its photo is read for them (GET
 * /api/mailbox/:id/card-media/:fileId), which the apps do only after the tap on a covered photo (memories contract
 * section 10: nothing is prefetched). Their list and mantel then draw it (frontThumbs). Only while the card
 * round is on, only while the photo is still covered for them, once. Never throws: the photo is read either way.
 */
async function noteUncovered(mail, readerId, file) {
  if (!cardImprovementsOn() || file?.metadata?.kind !== 'photo' || photoUncovered(mail)) return;
  if (!holidayCards.isPhotoCardDesign(mail?.mail_extracted?.card?.design)) return;
  try {
    if (!(await photoCovered(readerId, mail.sender_user_id))) return;
    // Only this key is written (holidayCards.setCardKeys), so a change to the card at the same moment is kept.
    await holidayCards.setCardKeys(mail.id, { set: { photo_uncovered: true } });
  } catch (error) {
    logger.warn('Card photo uncover not kept', { mailId: mail?.id, error: error.message });
  }
}

/**
 * A photo card's front as a list, the mantel and a Sent row draw it (`card.front_thumb`), for each of `rows` that is
 * one: a Map of the row's id to { frame, caption, covered: false, file_id, width, height, url }, `url` the photo's small
 * copy (SMALL) through the route its table reads it by, `width` and `height` the photo's own. For the person it went to
 * (the lists show only what has arrived): once its seal has lifted, from their connection or once they uncovered it on
 * the table; else { frame, caption, covered: true } and nothing of the photo. Nothing at all while it is sealed. `own`
 * (Sent): the sender's own cards, never covered, also while sealed for the other person. Empty while the card round is
 * off. A row whose stored copy can't be read is left out, and draws the stock picture as before; so is every row when
 * the page's reads fail. Never throws, so a list can start it before its other reads and wait for it last.
 *
 * However many photo cards a page holds, its reads go out together: the stored copies (their rows in one read, then
 * the copies side by side), and for the person they went to one read of who among the senders is their connection
 * (uncoveredSenders) and one of blocks (blockedBeforeDeliveryOf). Two round trips in all.
 */
async function frontThumbs(rows, { readerId, own = false, now = new Date() }) {
  const thumbs = new Map();
  try {
    if (!cardImprovementsOn() || !UUID.test(String(readerId || ''))) return thumbs;
    const photoCards = (rows || []).filter((mail) => mail?.object_id && holidayCards.isCard(mail)
      && holidayCards.isPhotoCardDesign(mail.mail_extracted.card.design)
      && (own ? !holidayCards.notDeliveredOf(mail)
        : String(mail.recipient_user_id) === String(readerId) && !holidayCards.isSealed(mail, now)));
    if (!photoCards.length) return thumbs;
    const stillCovered = own ? [] : photoCards.filter((mail) => !photoUncovered(mail));
    const [payloads, open, blocked] = await Promise.all([
      mailObjects.readPayloads(photoCards.map((mail) => mail.object_id)),
      stillCovered.length ? uncoveredSenders(readerId, stillCovered.map((mail) => mail.sender_user_id)) : new Set(),
      own ? new Set() : blockedBeforeDeliveryOf(photoCards, readerId),
    ]);
    for (const mail of photoCards) {
      const media = blocked.has(mail.id) ? null : holidayCards.mediaOf(payloads.get(String(mail.object_id))?.payload);
      const photo = media?.photo?.file_id ? media.photo : null;
      if (!photo || !media.front) continue;
      const front = { frame: media.front.frame, ...(media.front.style ? { style: media.front.style } : {}),
        caption: media.front.caption || null };
      const covered = !own && !photoUncovered(mail) && !open.has(String(mail.sender_user_id));
      thumbs.set(mail.id, covered ? { ...front, covered: true } : { ...front, covered: false, file_id: photo.file_id,
        width: photo.width ?? null, height: photo.height ?? null,
        url: `/api/mailbox/${own ? 'sent/' : ''}${mail.id}/card-media/${photo.file_id}?size=small` });
    }
    return thumbs;
  } catch (error) {
    logger.warn('Photo card fronts not read for a list', { error: error.message });
    return new Map();
  }
}

/**
 * Of these senders, those whose card photos are not covered for `readerId` (photoCovered for many at once, in one
 * read): the reader themselves and their connections now. A Set of ids; when it can't be told, only the reader.
 */
async function uncoveredSenders(readerId, senderIds) {
  const open = new Set();
  const others = [];
  for (const id of new Set(senderIds.map((value) => String(value || '')))) {
    if (id === String(readerId)) open.add(id);
    else if (UUID.test(id)) others.push(id);
  }
  if (!others.length) return open;
  const list = others.join(',');
  const { data, error } = await supabaseAdmin.from('Relationship').select('requester_id, addressee_id').eq('status', 'accepted')
    .or(`and(requester_id.eq.${readerId},addressee_id.in.(${list})),and(requester_id.in.(${list}),addressee_id.eq.${readerId})`);
  if (error) {
    logger.warn('Card photo cover not decided', { error: error.message });
    return open;
  }
  for (const row of data || []) open.add(String(String(row.requester_id) === String(readerId) ? row.addressee_id : row.requester_id));
  return open;
}

/**
 * Of these cards to `readerId`, those whose two people's block came before the card was delivered (blockedBeforeDelivery
 * for many at once, in one read): a Set of their ids. Throws when it can't be told (frontThumbs then draws none).
 */
async function blockedBeforeDeliveryOf(mails, readerId) {
  const dated = mails.filter((mail) => mail.sender_user_id && mail.recipient_user_id && mail.delivered_at);
  const senders = [...new Set(dated.map((mail) => String(mail.sender_user_id)))].filter((id) => UUID.test(id));
  if (!senders.length) return new Set();
  const list = senders.join(',');
  const { data, error } = await supabaseAdmin.from('UserBlock').select('blocker_user_id, blocked_user_id, created_at')
    .or(`and(blocker_user_id.eq.${readerId},blocked_user_id.in.(${list})),and(blocker_user_id.in.(${list}),blocked_user_id.eq.${readerId})`);
  if (error) throw new Error(error.message);
  const blocked = new Set();
  const reader = String(readerId);
  for (const mail of dated) {
    const other = String(mail.sender_user_id);
    const deliveredAt = Date.parse(mail.delivered_at);
    const between = (block) => (String(block.blocker_user_id) === reader && String(block.blocked_user_id) === other)
      || (String(block.blocker_user_id) === other && String(block.blocked_user_id) === reader);
    if ((data || []).some((block) => between(block) && Date.parse(block.created_at) < deliveredAt)) blocked.add(mail.id);
  }
  return blocked;
}

// A few small copies are made at a time (one at a time, a mailbox of photo cards drew them one after another for the
// whole server): the stored photo is read inside its turn, so at most that many full-size photos are in memory however
// many small copies are asked for at once.
const SMALL_AT_ONCE = 3;
// The longest a small copy waits for its stored photo. A read that never ended held its turn for good, and with it
// every small copy after it; past this the read is ended and the photo is answered as stored (send).
const SMALL_READ_MS = 20 * 1000;
let smallRunning = 0;
const smallWaiting = [];

/** A stored photo's bytes, read within SMALL_READ_MS. */
async function storedPhoto(file) {
  const limit = AbortSignal.timeout(SMALL_READ_MS);
  const object = await s3.getObjectStream(file.file_path, bucketOf(file), undefined, { abortSignal: limit });
  const stop = () => object.body?.destroy?.(new Error('The stored photo took too long to read'));
  limit.addEventListener('abort', stop, { once: true });
  try {
    if (limit.aborted) stop();
    const chunks = [];
    for await (const chunk of object.body) chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
    return Buffer.concat(chunks);
  } finally {
    limit.removeEventListener('abort', stop);
  }
}

/** A stored photo's small copy (SMALL), a JPEG with no metadata. */
function smallCopy(file) {
  return new Promise((resolve, reject) => {
    const go = () => {
      smallRunning += 1;
      storedPhoto(file)
        .then((photo) => sharp(photo, { limitInputPixels: MAX_INPUT_PIXELS })
          .resize(SMALL.long_side, SMALL.long_side, { fit: 'inside', withoutEnlargement: true })
          .jpeg({ quality: SMALL.quality, mozjpeg: true })
          .toBuffer())
        .then(resolve, reject)
        .finally(() => {
          smallRunning -= 1;
          const next = smallWaiting.shift();
          if (next) next();
        });
    };
    if (smallRunning < SMALL_AT_ONCE) go(); else smallWaiting.push(go);
  });
}

/**
 * Whether a block between the card's two people came before it was delivered (contract section 8's backstop): such a
 * piece is never readable, whatever the withdrawal at the block did. Throws when it can't be told (callers refuse).
 */
async function blockedBeforeDelivery(mail) {
  const a = mail?.sender_user_id;
  const b = mail?.recipient_user_id;
  if (!a || !b || !mail.delivered_at) return false;
  const { data, error } = await supabaseAdmin.from('UserBlock').select('id')
    .or(`and(blocker_user_id.eq.${a},blocked_user_id.eq.${b}),and(blocker_user_id.eq.${b},blocked_user_id.eq.${a})`)
    .lt('created_at', new Date(mail.delivered_at).toISOString())
    .limit(1);
  if (error) throw new Error(error.message);
  return Boolean(data?.length);
}

// One HTTP byte range against the file's size (as the chat files route reads it): null for none or one not served.
function byteRange(header, size) {
  const match = /^bytes=(\d*)-(\d*)$/.exec(header || '');
  if (!match || (!match[1] && !match[2]) || !Number.isSafeInteger(size) || size <= 0) return null;
  if (!match[1]) {
    const suffix = Number(match[2]);
    return suffix > 0 ? { start: Math.max(0, size - suffix), end: size - 1 } : { unsatisfiable: true };
  }
  const start = Number(match[1]);
  if (match[2] && Number(match[2]) < start) return null;
  if (start >= size) return { unsatisfiable: true };
  return { start, end: match[2] ? Math.min(Number(match[2]), size - 1) : size - 1 };
}

const notFound = (res) => res.status(404).json({ error: 'This isn’t here any more.', code: 'CARD_MEDIA_NOT_FOUND' });

/**
 * Answers a file's bytes from storage: private, no-store, a byte range for a voice or a Live Photo's moving part. A
 * photo asked for with `?size=small` while the card round is on: its small copy (SMALL; the stored photo when one can't
 * be made), which a signed-in reader's own app or browser may keep for five minutes.
 */
async function send(req, res, file) {
  res.set('Cache-Control', 'private, no-store');
  if (cardImprovementsOn() && req.query?.size === 'small' && file.metadata?.kind === 'photo') {
    const small = await smallCopy(file).catch((error) => {
      logger.warn('Card photo small copy not made', { fileId: file.id, error: error.message });
      return null;
    });
    if (small) {
      // A list or a mantel asks for the same small copy every time it is drawn, and each answer is made again from the
      // stored photo. So a signed-in reader's own app or browser may keep it a few minutes (never a shared cache). A
      // read from a card's link, with no account, is not kept.
      if (req.user?.id) res.set('Cache-Control', 'private, max-age=300');
      res.set({ 'Content-Disposition': 'inline', 'X-Content-Type-Options': 'nosniff', 'Content-Length': String(small.length) });
      return res.type('image/jpeg').end(small);
    }
  }
  const size = Number(file.file_size);
  const ranged = file.metadata?.kind === 'voice' || file.metadata?.kind === 'live';
  const range = ranged ? byteRange(req.headers.range, size) : null;
  if (range?.unsatisfiable) return res.status(416).set('Content-Range', `bytes */${size}`).end();
  let object;
  try {
    object = await s3.getObjectStream(file.file_path, bucketOf(file), range ? `bytes=${range.start}-${range.end}` : undefined);
  } catch (error) {
    if (error?.name === 'NoSuchKey' || error?.$metadata?.httpStatusCode === 404) return notFound(res);
    throw error;
  }
  res.set({ 'Content-Disposition': 'inline', 'X-Content-Type-Options': 'nosniff',
    ...(ranged ? { 'Accept-Ranges': 'bytes' } : {}) });
  res.type(file.mime_type);
  if (object.contentRange) res.status(206).set('Content-Range', object.contentRange);
  if (Number.isSafeInteger(object.contentLength)) res.set('Content-Length', String(object.contentLength));
  return pipeline(object.body, res).catch((error) => {
    logger.warn('Card media stream ended early', { fileId: file.id, interrupted: error.code === 'ERR_STREAM_PREMATURE_CLOSE' });
  });
}

// ---- Removing ----

/** Removes files: the object, then the row (a row whose object couldn't be removed is marked deleted for cleanup). */
async function removeFiles(files) {
  let removed = 0;
  for (const file of files) {
    const key = file.metadata?.storage_key;
    const gone = key === file.file_path && String(key || '').startsWith(PREFIX) ? await s3.deleteFromS3(key, bucketOf(file)) : false;
    const write = gone
      ? supabaseAdmin.from('File').delete().eq('id', file.id)
      : supabaseAdmin.from('File').update({ is_deleted: true, deleted_at: new Date().toISOString() }).eq('id', file.id);
    const { error } = await write;
    if (error) logger.warn('Card media row not removed', { fileId: file.id, error: error.message });
    else if (gone) removed += 1;
  }
  return removed;
}

/** Every card file tied to any of these cards, as one card's (`mail_id`) or as one of a list's (`mail_ids`). */
async function filesForMailIds(mailIds) {
  const ids = [...new Set(mailIds.filter((id) => UUID.test(String(id || ''))).map(String))];
  const byId = new Map();
  for (let i = 0; i < ids.length; i += 20) {
    const chunk = ids.slice(i, i + 20);
    const reads = [
      supabaseAdmin.from('File').select(FILE_SELECT).eq('file_context', CONTEXT).in('metadata->>mail_id', chunk),
      ...chunk.map((id) => supabaseAdmin.from('File').select(FILE_SELECT).eq('file_context', CONTEXT)
        .contains('metadata->mail_ids', JSON.stringify([id]))),
    ];
    for (const { data, error } of await Promise.all(reads)) {
      if (error) throw new Error(error.message);
      for (const file of data || []) byId.set(file.id, file);
    }
  }
  return [...byId.values()];
}

// A list ties its file to its cards before it stores them (bindList), so for a moment the file is tied to cards that
// have no row yet. While its ties were written this recently, such a card is taken to be on its way.
const TIES_SETTLE_MS = 5 * 60 * 1000;

/**
 * Whether a list's file is tied, as it is now, to a card with no row that may still be on its way. `known`: the cards
 * that have a row, and the ones that are gone.
 */
async function tiedToCardOnItsWay(file, known) {
  if (!tiedByList(file)) return false;
  const fresh = await fileForTies(file.id);
  return Boolean(fresh?.updated_at) && Date.now() - Date.parse(fresh.updated_at) < TIES_SETTLE_MS
    && boundMailIds(fresh).some((id) => !known.has(id));
}

/**
 * The files of cards that are gone (`goneIds`: taken back, or withdrawn by a block): a file no other card someone can
 * still read is on goes, as one card's file always has; a list's file that other cards still carry only loses its tie
 * to the cards that are gone (and to any other card withdrawn since), so those keep their photo and voice. So does a
 * list's file tied to cards being stored at this moment (the rest of a list sent while one of its cards is taken
 * back): removed, those cards were stored pointing at a photo that was gone. Answers how many files went.
 */
async function detachOrRemove(files, goneIds) {
  if (!files.length) return 0;
  const gone = new Set(goneIds.map(String));
  const others = [...new Set(files.flatMap(boundMailIds).filter((id) => !gone.has(id)))];
  const live = new Set();
  const withdrawn = new Set();
  for (let i = 0; i < others.length; i += 200) {
    const { data: cards, error } = await supabaseAdmin.from('Mail').select('id, escrow_status').in('id', others.slice(i, i + 200));
    if (error) throw new Error(error.message);
    for (const card of cards || []) (card.escrow_status === 'withdrawn' ? withdrawn : live).add(String(card.id));
  }
  const known = new Set([...gone, ...live, ...withdrawn]);
  const doomed = [];
  for (const file of files) {
    if (!boundMailIds(file).some((id) => live.has(id)) && !(await tiedToCardOnItsWay(file, known))) {
      doomed.push(file);
      continue;
    }
    try {
      for (let attempt = 0, landed = false; attempt < TIE_TRIES && !landed; attempt += 1) {
        const fresh = await fileForTies(file.id);
        const bound = boundMailIds(fresh);
        const kept = bound.filter((id) => !gone.has(id) && !withdrawn.has(id));
        if (!fresh || kept.length === bound.length) break;
        landed = await writeTies(fresh, kept);
      }
    } catch (error) {
      logger.warn('Card media not untied from a card that is gone', { fileId: file.id, error: error.message });
    }
  }
  return doomed.length ? removeFiles(doomed) : 0;
}

/**
 * Removes the photo and voice of a card that was taken back or withdrawn (contract section 11: before delivery, taking
 * back removes its media). A list's file stays for the list's other cards and only loses this one (detachOrRemove).
 * Best effort: whatever stays is marked for cleanup.
 */
async function removeForMail(mailId) {
  try {
    const files = await filesForMailIds([mailId]);
    if (files.length) await detachOrRemove(files, [mailId]);
  } catch (error) {
    logger.warn('Card media not removed', { mailId, error: error.message });
  }
}

/**
 * Removes the photo and voice of the cards a block between these two people withdrew (contract section 8; the block
 * itself withdraws them in the database, 20261103053000_pending_mail_personal_blocks). Best effort: what stays is
 * unreachable (a withdrawn card has no reader) and the nightly cleanup removes it. Answers how many files went.
 */
async function removeWithdrawnBetween(a, b) {
  try {
    const { data: cards, error } = await supabaseAdmin.from('Mail').select('id')
      .in('sender_user_id', [a, b]).eq('escrow_status', 'withdrawn')
      .eq('mail_extracted->card->withdrawn->>reason', 'blocked');
    if (error) throw new Error(error.message);
    const ids = (cards || []).map((card) => String(card.id));
    if (!ids.length) return 0;
    const files = await filesForMailIds(ids);
    return files.length ? detachOrRemove(files, ids) : 0;
  } catch (error) {
    logger.warn('Card media of withdrawn cards not removed', { error: error.message });
    return 0;
  }
}

const CLEANUP_GRACE_MS = 7 * 24 * 60 * 60 * 1000;
const CLEANUP_BATCH = 200;

/**
 * The nightly cleanup (contract section 11): after seven days, an upload no card took, or one whose card is gone or was
 * withdrawn (taken back, or by a block), goes; so does a stored object no File row names any more (an account's rows go
 * with it). A file on a card someone can still read is never removed, whatever its age; a row marked deleted (its
 * object couldn't be removed before) is tried again. Answers { removed, orphans }.
 */
async function cleanup(now = new Date()) {
  const before = new Date(now.getTime() - CLEANUP_GRACE_MS).toISOString();
  let removed = 0;
  let after = null;
  for (let round = 0; round < 25; round += 1) {
    let query = supabaseAdmin.from('File').select(FILE_SELECT).eq('file_context', CONTEXT).lt('created_at', before)
      .order('id').limit(CLEANUP_BATCH);
    if (after) query = query.gt('id', after);
    const { data: files, error } = await query;
    if (error) throw new Error(error.message);
    if (!files?.length) break;
    after = files[files.length - 1].id;
    const cardIds = [...new Set(files.flatMap(boundMailIds))];
    const live = new Set();
    for (let i = 0; i < cardIds.length; i += 200) {
      const chunk = cardIds.slice(i, i + 200);
      const { data: cards, error: cardError } = await supabaseAdmin.from('Mail').select('id, escrow_status').in('id', chunk);
      if (cardError) throw new Error(cardError.message);
      for (const card of cards || []) if (card.escrow_status !== 'withdrawn') live.add(String(card.id));
    }
    const doomed = files.filter((f) => {
      if (f.is_deleted) return true;
      const ids = boundMailIds(f);
      return !ids.length || !ids.some((id) => live.has(id));
    });
    if (doomed.length) removed += await removeFiles(doomed);
    if (files.length < CLEANUP_BATCH) break;
  }
  // Rows marked deleted more recently (an object a take-back couldn't remove) are tried again too.
  const { data: marked, error: markedError } = await supabaseAdmin.from('File').select(FILE_SELECT)
    .eq('file_context', CONTEXT).eq('is_deleted', true).gte('created_at', before).limit(CLEANUP_BATCH);
  if (markedError) throw new Error(markedError.message);
  if (marked?.length) removed += await removeFiles(marked);

  // Objects no row names (written before the grace period): an upload that stopped between storing and saving, or an
  // account deleted with its rows.
  let orphans = 0;
  const keys = await s3.listKeysWrittenBefore(PREFIX, Date.parse(before), 1000, CARD_MEDIA_BUCKET);
  for (let i = 0; i < keys.length; i += 100) {
    const page = keys.slice(i, i + 100).filter((key) => key.startsWith(PREFIX) && !key.includes('..'));
    if (!page.length) continue;
    const { data: named, error: namedError } = await supabaseAdmin.from('File').select('file_path').in('file_path', page);
    if (namedError) throw new Error(namedError.message);
    const known = new Set((named || []).map((row) => row.file_path));
    for (const key of page.filter((k) => !known.has(k))) if (await s3.deleteFromS3(key, CARD_MEDIA_BUCKET)) orphans += 1;
  }
  return { removed, orphans };
}

module.exports = {
  CONTEXT, STORAGE_CONTRACT, PREFIX, PHOTO, VOICE, LIVE, ALT_LIMIT, DRAFT_MS,
  memoriesOn, voiceOn, controls, cardPhoto, cardLive, movieDurationMs, liveTooLarge, looksLikeVideo, storeUpload, mediaRef, expiresAt,
  checkRefs, cleanAlt, digestMedia, bind, unbind, bindList, unbindList, boundFile, boundMailIds, ownFile, photoCovered, blockedBeforeDelivery, send,
  SMALL, photoUncovered, noteUncovered, frontThumbs,
  removeFiles, removeForMail, removeWithdrawnBetween, cleanup, notFound, photoTooLarge,
};
