/**
 * The picture at the top of a person's own profile, in the place of the sky (routes/upload.js POST /profile-cover,
 * PUT and DELETE /api/profile-page/me/cover). The whole picture is kept, so a tap can show all of it, and with it the
 * part the person chose for the top (`frame`, in shares of the picture's width and height): a phone, a tablet and the
 * web have tops of different shapes, and each draws the smallest part of its own shape that holds the frame.
 *
 * It lives where a business's banner does: a File row, `User.cover_photo_file_id` and `User.cover_photo_url`. The
 * picture's size and its frame are in the File row's metadata.
 */

const supabaseAdmin = require('../../config/supabaseAdmin');
const logger = require('../../utils/logger');
const s3 = require('../s3Service');

const FILE_CONTEXT = 'profile_cover';
/** Enough for a tablet's whole screen, and for the chosen part to stay sharp on a phone. */
const LONG_SIDE = 2400;
/** The top's shape when no part was chosen: a phone's, a little over twice as wide as it is tall. */
const TOP_SHAPE = 2.2;
/** The smallest part that can be chosen: a fifth of the picture, past which it is only blur. */
const SMALLEST = 0.2;

/** What the page's read adds to the person's row (person.js), for `coverOf`. */
const COVER_SELECT = 'cover_photo_url, cover_file:File!User_cover_photo_file_id_fkey(file_url, file_context, metadata, is_deleted)';

class CoverRefusal extends Error {
  constructor(status, code, message) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

const round = (n) => Math.round(n * 10000) / 10000;

/** The middle of the picture, as large a part of the top's shape as it holds. */
function middleOf(width, height) {
  const shape = width / height;
  const w = shape > TOP_SHAPE ? TOP_SHAPE / shape : 1;
  const h = shape > TOP_SHAPE ? 1 : shape / TOP_SHAPE;
  return { x: round((1 - w) / 2), y: round((1 - h) / 2), width: round(w), height: round(h) };
}

/** The chosen part as sent (an object, or its JSON in a form field), kept inside the picture. Undefined: none sent. */
function readFrame(sent) {
  if (sent === undefined || sent === null || sent === '') return undefined;
  let value = sent;
  if (typeof sent === 'string') {
    try { value = JSON.parse(sent); } catch { value = null; }
  }
  const sides = value && typeof value === 'object' && !Array.isArray(value)
    ? [value.x, value.y, value.width, value.height] : [];
  // A hair past an edge is rounding on the phone; more than that isn't a part of the picture.
  const ok = sides.length === 4 && sides.every((n) => typeof n === 'number' && Number.isFinite(n) && n >= -0.01 && n <= 1.01)
    && value.width > 0 && value.height > 0 && value.x + value.width <= 1.02 && value.y + value.height <= 1.02
    && Math.max(value.width, value.height) >= SMALLEST - 0.01;
  if (!ok) throw new CoverRefusal(400, 'COVER_FRAME_INVALID', 'Choose the part of the picture to show at the top.');
  const width = Math.min(1, value.width);
  const height = Math.min(1, value.height);
  return {
    x: round(Math.min(1 - width, Math.max(0, value.x))), y: round(Math.min(1 - height, Math.max(0, value.y))),
    width: round(width), height: round(height),
  };
}

/** The page's `header.cover` from the person's row, or null: no picture, or one that has been taken down. */
function coverOf(row) {
  const file = row?.cover_file;
  if (!row?.cover_photo_url || !file || file.is_deleted || file.file_context !== FILE_CONTEXT || file.file_url !== row.cover_photo_url) return null;
  const { width, height, frame } = file.metadata || {};
  if (!(width > 0) || !(height > 0)) return null;
  return { url: row.cover_photo_url, width, height, frame: frame || middleOf(width, height) };
}

async function readRow(userId) {
  const { data, error } = await supabaseAdmin.from('User')
    .select('account_type, cover_photo_file_id').eq('id', userId).maybeSingle();
  if (error) throw error;
  return data;
}

/** Takes down a picture nobody uses any more: its row and its bytes. One that can't be taken down is only logged. */
async function takeDown(userId, fileId) {
  if (!fileId) return;
  try {
    const { data: file, error } = await supabaseAdmin.from('File').select('id, file_path, file_context')
      .eq('id', fileId).eq('user_id', userId).maybeSingle();
    if (error) throw error;
    if (file?.file_context !== FILE_CONTEXT) return;
    const { error: deleteError } = await supabaseAdmin.rpc('soft_delete_file', { p_file_id: fileId, p_user_id: userId });
    if (deleteError) throw deleteError;
    await s3.deleteFromS3(file.file_path);
  } catch (err) {
    logger.warn('Old profile picture at the top not taken down', { userId, fileId, error: err.message });
  }
}

/** Keeps an uploaded picture (already checked, upright and without metadata) as the person's, in the place of the last one. */
async function saveCover(userId, { buffer, frame: sent, abortSignal }) {
  const frame = readFrame(sent);
  const row = await readRow(userId);
  if (!row) throw new CoverRefusal(404, 'PROFILE_NOT_FOUND', 'This profile isn\'t here.');
  if (row.account_type === 'business' || row.account_type === 'curator') {
    throw new CoverRefusal(403, 'COVER_PERSONAL_ONLY', 'This picture is for a personal profile. A business has its own banner.');
  }
  let picture;
  try {
    picture = await require('sharp')(buffer)
      .rotate()
      .resize(LONG_SIDE, LONG_SIDE, { fit: 'inside', withoutEnlargement: true })
      .webp({ quality: 82 })
      .toBuffer({ resolveWithObject: true });
  } catch (err) {
    logger.warn('Profile cover not readable', { userId, error: err.message });
    throw new CoverRefusal(415, 'PHOTO_UNREADABLE', 'This picture can\'t be opened. Choose another one.');
  }
  const { width, height } = picture.info;
  const key = s3.generateOpaqueS3Key('profile-covers', 'cover.webp');
  const { url } = await s3.uploadToS3(picture.data, key, 'image/webp', undefined, { abortSignal });
  const metadata = { width, height, frame: frame || middleOf(width, height) };
  const { data: file, error: fileError } = await supabaseAdmin.from('File').insert({
    user_id: userId, filename: key.split('/').pop(), original_filename: 'cover.webp', file_path: key, file_url: url,
    file_size: picture.data.length, mime_type: 'image/webp', file_extension: 'webp', file_type: 'other',
    file_context: FILE_CONTEXT, visibility: 'public', processing_status: 'completed', metadata,
  }).select('id').single();
  if (fileError) {
    await s3.deleteFromS3(key);
    throw fileError;
  }
  const { error } = await supabaseAdmin.from('User')
    .update({ cover_photo_url: url, cover_photo_file_id: file.id, updated_at: new Date().toISOString() }).eq('id', userId);
  if (error) {
    await takeDown(userId, file.id);
    throw error;
  }
  await takeDown(userId, row.cover_photo_file_id);
  return { cover: { url, ...metadata } };
}

/** PUT /me/cover `{ frame }`: another part of the same picture. */
async function moveCover(userId, body) {
  const frame = readFrame(body?.frame);
  if (!frame) throw new CoverRefusal(400, 'COVER_FRAME_INVALID', 'Choose the part of the picture to show at the top.');
  const row = await readRow(userId);
  const { data: file, error } = row?.cover_photo_file_id
    ? await supabaseAdmin.from('File').select('id, file_url, file_context, metadata, is_deleted').eq('id', row.cover_photo_file_id).maybeSingle()
    : { data: null, error: null };
  if (error) throw error;
  if (!file || file.is_deleted || file.file_context !== FILE_CONTEXT) {
    throw new CoverRefusal(404, 'COVER_NOT_FOUND', 'There\'s no picture at the top of your profile now. Choose one first.');
  }
  const metadata = { ...file.metadata, frame };
  const { error: saveError } = await supabaseAdmin.from('File')
    .update({ metadata, updated_at: new Date().toISOString() }).eq('id', file.id);
  if (saveError) throw saveError;
  return { cover: { url: file.file_url, width: metadata.width, height: metadata.height, frame } };
}

/** DELETE /me/cover: the sky again. With no picture there is nothing to do, and the answer is the same. */
async function removeCover(userId) {
  const row = await readRow(userId);
  if (row?.cover_photo_file_id && row.account_type !== 'business' && row.account_type !== 'curator') {
    const { error } = await supabaseAdmin.from('User')
      .update({ cover_photo_url: null, cover_photo_file_id: null, updated_at: new Date().toISOString() })
      .eq('id', userId).eq('cover_photo_file_id', row.cover_photo_file_id);
    if (error) throw error;
    await takeDown(userId, row.cover_photo_file_id);
  }
  return { cover: null };
}

module.exports = { COVER_SELECT, CoverRefusal, coverOf, saveCover, moveCover, removeCover };
