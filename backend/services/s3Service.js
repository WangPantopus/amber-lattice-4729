// ============================================================
// S3 SERVICE — Upload, delete, presigned URL generation
// ============================================================

const { PutObjectCommand, DeleteObjectCommand, GetObjectCommand, HeadObjectCommand, ListObjectsV2Command } = require('@aws-sdk/client-s3');
const { getSignedUrl } = require('@aws-sdk/s3-request-presigner');
const crypto = require('crypto');
const path = require('path');
const { s3Client, S3_BUCKET, CLOUDFRONT_URL, S3_REGION, S3_STORAGE_NAMESPACE } = require('../config/aws');
const logger = require('../utils/logger');

const ALLOWED_IMAGE_TYPES = ['image/jpeg', 'image/png', 'image/gif', 'image/webp', 'image/avif', 'image/heic', 'image/heif'];
const ALLOWED_VIDEO_TYPES = ['video/mp4', 'video/quicktime', 'video/x-msvideo', 'video/webm'];
const ALLOWED_DOC_TYPES = [
  'application/pdf', 'application/msword',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'application/vnd.ms-excel',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  'text/plain',
];
const ALL_ALLOWED_TYPES = [...ALLOWED_IMAGE_TYPES, ...ALLOWED_VIDEO_TYPES, ...ALLOWED_DOC_TYPES];
const MAX_FILE_SIZES = { image: 10*1024*1024, video: 100*1024*1024, document: 25*1024*1024 };

function categorizeFile(mimeType) {
  if (ALLOWED_IMAGE_TYPES.includes(mimeType)) return 'image';
  if (ALLOWED_VIDEO_TYPES.includes(mimeType)) return 'video';
  if (ALLOWED_DOC_TYPES.includes(mimeType)) return 'document';
  return null;
}

function generateS3Key(folder, originalFilename, userId) {
  return generateOpaqueS3Key(`${folder}/${userId}`, originalFilename);
}

// A key that names no uploader, for files a letter carries: a letter can be sent as a business, its recipients see
// the file's URL, and the uploader's id in it would name the person behind the business.
function generateOpaqueS3Key(folder, originalFilename) {
  const ext = path.extname(originalFilename).toLowerCase();
  const ts = Date.now();
  const rand = crypto.randomBytes(8).toString('hex');
  return `${folder}/${ts}_${rand}${ext}`;
}

function getPublicUrl(key) {
  if (CLOUDFRONT_URL) return `${CLOUDFRONT_URL}/${key}`;
  return `https://${S3_BUCKET}.s3.${S3_REGION}.amazonaws.com/${key}`;
}

/** True when a URL points into this deployment's public file storage (a file uploaded through the API). */
function isPublicStorageUrl(url) {
  try {
    const base = new URL(getPublicUrl(''));
    const reference = new URL(url);
    return reference.origin === base.origin && !reference.username && !reference.password
      && reference.pathname.startsWith(base.pathname);
  } catch {
    return false;
  }
}

// Files kept in the same bucket that are never public: served only by the API, to the people they belong to (a chat's
// files to its room, the assistant's photos to their owner, a card's photo or voice to the card's reader).
const PRIVATE_KEY_PREFIXES = ['chat/', 'ai-chat/', 'holiday-card-media/', 'card-guest-photo/'];

/** A key as the log may say it. The picture on a card made without an account ends in a secret of the server's: not that. */
const keyForLog = (key) => String(key).replace(/^(card-guest-photo\/[0-9a-f-]{36})_.*$/, '$1');

/**
 * The storage key of a public file from its URL, or null: a URL into this deployment's public storage whose key is
 * well formed and not one of the private folders above. A post's media must be this, since the server may read the
 * file itself (a field card shows the photo to the model): `isPublicStorageUrl` alone also passes a URL that names a
 * private file, which would have the server read someone's chat photo on a stranger's behalf.
 */
function publicFileKey(url) {
  if (!isPublicStorageUrl(url)) return null;
  let key;
  try {
    key = decodeURIComponent(new URL(url).pathname.slice(new URL(getPublicUrl('')).pathname.length));
  } catch {
    // A stray "%" that isn't an escape.
    return null;
  }
  key = key.replace(/^\/+/, '');
  if (!key || key.includes('\\') || key.split('/').some((part) => part === '..' || part === '.')) return null;
  return PRIVATE_KEY_PREFIXES.some((prefix) => key.startsWith(prefix)) ? null : key;
}

const S3_OBJECT_ACL = (process.env.AWS_S3_OBJECT_ACL || '').trim();

function buildPutObjectParams(baseParams) {
  // Buckets with Object Ownership = "Bucket owner enforced" reject any ACL header.
  if (S3_OBJECT_ACL) {
    return { ...baseParams, ACL: S3_OBJECT_ACL };
  }
  return baseParams;
}

// Every key is new for its bytes (a timestamp and random part, or a content hash), so a file never changes under
// its key: a client keeps it for a year without asking again. Chat files are private (served to room members
// through GET /api/chat/files/:id); everything else uploaded here is public. Before October 9 objects carried no
// cache metadata, so clients revalidated each view, and local Supabase storage answers a conditional GET with 200
// and an empty body (Android chat photos went blank from the second view).
const PUBLIC_IMMUTABLE = 'public, max-age=31536000, immutable';
const PRIVATE_IMMUTABLE = 'private, max-age=31536000, immutable';
// Photos shown to the assistant are read once by the API and deleted (services/ai/photos.js): no cache keeps a copy.
const PRIVATE_NO_STORE = 'private, no-store';

// `privateFile`: a file meant for its owner and the few people they give it to (a voice postscript, a photo of a
// parcel, a document), stored here by address: the viewer's own browser may keep it, shared caches and the CDN may not.
function cacheControl(key, privateFile = false) {
  // A card's own photo or voice is served only by the API to the card's reader (services/holidayCardMedia, guestCardPhoto).
  if (key.startsWith('ai-chat/') || key.startsWith('holiday-card-media/') || key.startsWith('card-guest-photo/')) return PRIVATE_NO_STORE;
  return privateFile || key.startsWith('chat/') ? PRIVATE_IMMUTABLE : PUBLIC_IMMUTABLE;
}

async function uploadToS3(buffer, key, contentType, objectMetadata, { contentLength, abortSignal, bucket = S3_BUCKET, privateFile = false } = {}) {
  if (typeof buffer?.on === 'function' && typeof buffer.destroy === 'function') {
    // A file stream whose file has gone (the request ended, and its temporary files with it) says so only after the
    // send below was refused. With nobody listening, that error ends the process.
    buffer.on('error', () => {});
    // A send that is already called off never reads the stream: it is closed here and not handed over at all.
    if (abortSignal?.aborted) {
      buffer.destroy();
      abortSignal.throwIfAborted();
    }
  }
  const cmd = new PutObjectCommand(
    buildPutObjectParams({ Bucket: bucket, Key: key, Body: buffer, ContentType: contentType,
      CacheControl: cacheControl(key, privateFile),
      ...(contentLength === undefined ? {} : { ContentLength: contentLength }),
      ...(objectMetadata ? { Metadata: objectMetadata } : {}) })
  );
  try { await s3Client.send(cmd, { abortSignal }); }
  finally { if (typeof buffer.destroy === 'function') buffer.destroy(); }
  logger.info('S3 upload success', { key: keyForLog(key), size: contentLength ?? buffer.length });
  return { key, url: getPublicUrl(key) };
}

function chatFileStorageReference(id, userId, roomId, key, sha256) {
  if (![id, userId, roomId].every(value => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value))
    || !/^[0-9a-f]{64}$/.test(sha256)
    || !key.startsWith(`chat/${roomId}/${userId}/`) || key.includes('..')) {
    throw new Error('Invalid chat storage reference');
  }
  return { storage_contract: 'chat_upload_s3_v1', storage_bucket: S3_BUCKET,
    storage_namespace: S3_STORAGE_NAMESPACE, storage_key: key, storage_sha256: sha256 };
}

function chatFileObjectMetadata(id, userId, sha256) {
  return { 'pantopus-file-id': id, 'pantopus-owner-id': userId, 'pantopus-sha256': sha256 };
}

async function removeDeletedChatFile(file) {
  const metadata = file?.metadata;
  if (!file?.is_deleted || !metadata?.storage_cleanup_claim || !metadata.storage_cleanup_fenced
    || metadata.storage_contract !== 'chat_upload_s3_v1'
    || metadata.storage_bucket !== S3_BUCKET || metadata.storage_namespace !== S3_STORAGE_NAMESPACE
    || metadata.storage_key !== file.file_path) throw new Error('Invalid chat cleanup reference');
  chatFileStorageReference(file.id, file.user_id, metadata.room_id, file.file_path, metadata.storage_sha256);
  const params = { Bucket: metadata.storage_bucket, Key: metadata.storage_key };
  const head = async () => {
    try { return await s3Client.send(new HeadObjectCommand(params)); }
    catch (error) {
      if (error.$metadata?.httpStatusCode === 404 && ['NotFound', 'NoSuchKey'].includes(error.name)) return null;
      throw new Error('Chat storage absence could not be verified');
    }
  };
  const before = await head();
  if (before) {
    // An exact namespace/key alone does not establish ownership of its bytes.
    // Refuse versioned objects: deleting a current version is not a history purge.
    if ((before.VersionId && before.VersionId !== 'null')
      || before.Metadata?.['pantopus-file-id'] !== file.id
      || before.Metadata?.['pantopus-owner-id'] !== file.user_id
      || before.Metadata?.['pantopus-sha256'] !== metadata.storage_sha256) {
      throw new Error('Chat object ownership could not be verified');
    }
    const deleted = await s3Client.send(new DeleteObjectCommand(params));
    if (deleted.DeleteMarker || deleted.VersionId) throw new Error('Chat version history could not be verified');
    if (await head()) throw new Error('Chat object is still present');
  }
  // This proves current-object absence only. Keep the exact inventory/key even
  // after acknowledgement, so lost replies, late writes and provider history
  // can be reconciled without guessing a bucket or resurrecting a send intent.
  return { currentObjectAbsent: true, versionHistoryVerified: false };
}

async function uploadProfilePicture(buffer, originalFilename, userId, mimeType, opts) {
  const key = generateS3Key('profiles', originalFilename, userId);
  return uploadToS3(buffer, key, mimeType, undefined, opts);
}

async function uploadGigMedia(buffer, originalFilename, userId, gigId, mimeType, opts) {
  const key = generateS3Key(`gigs/${gigId}`, originalFilename, userId);
  return uploadToS3(buffer, key, mimeType, undefined, opts);
}

// Completion proof uses the existing Supabase private-bucket mechanism. The
// public S3/CDN path remains appropriate for ordinary gig attachments, but a
// private File flag cannot protect bytes served by that CDN.
const COMPLETION_UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
function completionStorageError(statusCode = 503) {
  return Object.assign(new Error(statusCode === 400 ? 'Invalid completion file reference.'
    : 'Private proof storage could not be verified. Please retry.'), { statusCode });
}
function privateGigCompletionReference(gigId, fileId) {
  if (![gigId, fileId].every(id => typeof id === 'string' && COMPLETION_UUID.test(id))) throw completionStorageError(400);
  return `/api/gigs/${gigId}/completion-files/${fileId}`;
}
function privateGigCompletionKey(file) {
  const metadata = file?.metadata;
  const gigId = metadata?.original_gig_id;
  const actorId = metadata?.original_user_id;
  if (!metadata || metadata.storage_contract !== 'gig_completion_v1'
    || ![gigId, actorId, file.id].every(id => typeof id === 'string' && COMPLETION_UUID.test(id))
    || !/^[a-f0-9]{64}$/.test(metadata.upload_sha256 || '')
    || (file.gig_id !== null && file.gig_id !== gigId)
    || (file.user_id !== null && file.user_id !== actorId)
    || file.file_type !== 'gig_attachment' || file.file_context !== 'gig_completion'
    || file.visibility !== 'private' || file.file_url !== privateGigCompletionReference(gigId, file.id)
    || !Number.isSafeInteger(Number(file.file_size)) || Number(file.file_size) <= 0
    || !categorizeFile(file.mime_type) || Number(file.file_size) > MAX_FILE_SIZES[categorizeFile(file.mime_type)]) {
    throw completionStorageError(400);
  }
  const key = `gig-completion/${gigId}/${actorId}/${file.id}/${metadata.upload_sha256}`;
  if (file.file_path !== key) throw completionStorageError(400);
  return key;
}
async function privateGigCompletionBucket(expected) {
  const name = (process.env.GIG_COMPLETION_BUCKET || '').trim();
  if (!/^[a-z0-9][a-z0-9-]{2,62}$/.test(name) || (expected !== undefined && expected !== name)) throw completionStorageError();
  const db = require('../config/supabaseAdmin');
  let result;
  try { result = await db.storage.getBucket(name); } catch (_) { throw completionStorageError(); }
  if (result?.error || result?.data?.public !== false) throw completionStorageError();
  return { name, bucket: db.storage.from(name) };
}
async function readPrivateGigCompletionBytes(bucket, file, key) {
  let result;
  try { result = await bucket.download(key); } catch (_) { throw completionStorageError(); }
  const blob = result?.data;
  if (result?.error || !blob || blob.size !== Number(file.file_size)) throw completionStorageError();
  let bytes;
  try { bytes = Buffer.from(await blob.arrayBuffer()); } catch (_) { throw completionStorageError(); }
  if (bytes.length !== Number(file.file_size)
    || crypto.createHash('sha256').update(bytes).digest('hex') !== file.metadata.upload_sha256) throw completionStorageError();
  return bytes;
}
async function preparePrivateGigCompletionFile() {
  return (await privateGigCompletionBucket()).name;
}
async function uploadPrivateGigCompletionFile(file, buffer) {
  const key = privateGigCompletionKey(file);
  if (file.is_deleted !== false || file.processing_status !== 'uploading'
    || !Buffer.isBuffer(buffer) || buffer.length !== Number(file.file_size)
    || crypto.createHash('sha256').update(buffer).digest('hex') !== file.metadata.upload_sha256) throw completionStorageError(400);
  const { bucket } = await privateGigCompletionBucket(file.metadata.storage_bucket);
  try {
    const result = await bucket.upload(key, buffer, { contentType: file.mime_type, cacheControl: '0', upsert: false });
    if (!result || result.error) throw completionStorageError();
  } catch (_) {
    // An unknown reply or concurrent matching upload must verify the exact bytes;
    // it must never overwrite an existing object or mint another public URL.
    await readPrivateGigCompletionBytes(bucket, file, key);
  }
}
async function downloadPrivateGigCompletionFile(file) {
  const key = privateGigCompletionKey(file);
  if (file.is_deleted !== false || file.processing_status !== 'completed') throw completionStorageError(400);
  const { bucket } = await privateGigCompletionBucket(file.metadata.storage_bucket);
  return readPrivateGigCompletionBytes(bucket, file, key);
}
async function removePrivateGigCompletionFile(file) {
  const key = privateGigCompletionKey(file);
  if (file.is_deleted !== true) throw completionStorageError(400);
  const { bucket } = await privateGigCompletionBucket(file.metadata.storage_bucket);
  let result;
  try { result = await bucket.remove([key]); } catch (_) { throw completionStorageError(); }
  if (!result || result.error) throw completionStorageError();
}

function privateGigCompletionId(url, gigId) {
  if (typeof url !== 'string' || !url.startsWith('/api/gigs/')) return null;
  const parts = url.split('/');
  if (parts.length !== 6 || parts[2] !== 'gigs' || parts[3] !== gigId || parts[4] !== 'completion-files'
    || !COMPLETION_UUID.test(parts[5])) throw completionStorageError(400);
  return parts[5];
}
async function completionFileCommand(name, args) {
  const result = await require('../config/supabaseAdmin').rpc(name, args);
  if (result?.error || !result?.data) throw completionStorageError();
  if (result.data.error) {
    const status = { NOT_FOUND: 404, FORBIDDEN: 403, COMPLETION_FILE_CHANGED: 409, INVALID_COMPLETION_FILE: 400 }[result.data.error] || 503;
    throw Object.assign(completionStorageError(status), { code: result.data.error });
  }
  return result.data;
}
async function createPrivateGigCompletionFile(gigId, userId, file) {
  if (![gigId, userId].every(id => typeof id === 'string' && COMPLETION_UUID.test(id))) throw completionStorageError(400);
  const fsp = require('node:fs/promises');
  const buffer = Buffer.isBuffer(file?.buffer) ? file.buffer : (file?.path ? await fsp.readFile(file.path) : null);
  const mime = file?.mimetype, category = categorizeFile(mime);
  if (!Buffer.isBuffer(buffer) || !buffer.length || !category || buffer.length > MAX_FILE_SIZES[category]) throw completionStorageError(400);
  const sha256 = crypto.createHash('sha256').update(buffer).digest('hex');
  // Retry discovery survives an unknown upload HTTP reply without another table
  // or client secret. The same task/actor/content/type selects the same File id;
  // the transaction compares its complete immutable identity before reuse.
  const digest = crypto.createHash('sha256').update(JSON.stringify(['gig_completion_v1', gigId, userId, sha256, mime])).digest('hex');
  const id = `${digest.slice(0, 8)}-${digest.slice(8, 12)}-5${digest.slice(13, 16)}-8${digest.slice(17, 20)}-${digest.slice(20, 32)}`;
  const bucket = await preparePrivateGigCompletionFile();
  const args = { p_gig_id: gigId, p_actor_id: userId, p_file_id: id };
  const reserved = await completionFileCommand('mutate_gig_completion_file', { ...args, p_action: 'reserve',
    p_payload: { bucket, sha256, mime_type: mime, file_size: buffer.length, file_name: 'proof' + path.extname(file.originalname || '').toLowerCase().slice(0, 10) } });
  const saved = reserved.file;
  const check = candidate => {
    if (!candidate || candidate.id !== id || candidate.user_id !== userId || candidate.gig_id !== gigId
      || candidate.metadata?.upload_sha256 !== sha256 || candidate.metadata?.storage_bucket !== bucket
      || candidate.file_size !== buffer.length || candidate.mime_type !== mime || candidate.is_deleted !== false) throw completionStorageError();
    privateGigCompletionKey(candidate);
  };
  check(saved);
  if (saved.processing_status === 'completed') return saved;
  await uploadPrivateGigCompletionFile(saved, buffer);
  const finished = await completionFileCommand('mutate_gig_completion_file', { ...args, p_action: 'finalize' });
  check(finished.file);
  if (finished.file.processing_status !== 'completed') throw completionStorageError();
  return finished.file;
}
async function getAuthorizedGigCompletionFile(gigId, actorId, fileId) {
  if (![gigId, actorId, fileId].every(id => typeof id === 'string' && COMPLETION_UUID.test(id))) throw completionStorageError(400);
  const result = await completionFileCommand('get_gig_completion_file', { p_gig_id: gigId, p_actor_id: actorId, p_file_id: fileId });
  const file = result.file;
  if (!file || file.id !== fileId || file.gig_id !== gigId || file.is_deleted !== false || file.processing_status !== 'completed') throw completionStorageError();
  privateGigCompletionKey(file);
  return file;
}
async function readAuthorizedGigCompletionFile(gigId, actorId, fileId) {
  const before = await getAuthorizedGigCompletionFile(gigId, actorId, fileId);
  const bytes = await downloadPrivateGigCompletionFile(before);
  // Apply the existing Home byte-delivery pattern: revocation, retirement or a
  // changed assignment during a provider read must prevent the late response.
  const after = await getAuthorizedGigCompletionFile(gigId, actorId, fileId);
  if (before.file_path !== after.file_path || before.metadata.storage_bucket !== after.metadata.storage_bucket
    || before.file_size !== after.file_size || before.mime_type !== after.mime_type) throw completionStorageError(409);
  return { file: after, bytes };
}

function gigCompletionKey(url, userId, gigId) {
  const invalid = () => Object.assign(new Error('Choose proof files uploaded by you for this task.'), { statusCode: 400 });
  let key;
  try {
    const base = new URL(getPublicUrl(''));
    const reference = new URL(url);
    if (reference.origin !== base.origin || reference.username || reference.password
      || !reference.pathname.startsWith(base.pathname)) throw invalid();
    key = decodeURIComponent(reference.pathname.slice(base.pathname.length));
  } catch { throw invalid(); }
  const parts = key.split('/');
  const same = (left, right) => String(left).toLowerCase() === String(right).toLowerCase();
  const webUpload = parts.length === 4 && parts[0] === 'gigs' && same(parts[1], gigId) && same(parts[2], userId);
  const nativeUpload = parts.length === 3 && parts[0] === 'uploads' && same(parts[1], userId);
  // Keep older basenames usable without permitting another path segment or
  // URL escapes. Ownership comes from the task/uploader path and actual object.
  if ((!webUpload && !nativeUpload) || !/^[a-zA-Z0-9][a-zA-Z0-9._-]*$/.test(parts.at(-1))) throw invalid();
  return key;
}

// A saved completion can be compared during recovery without depending on a
// new provider read. This only normalizes its owned path; it does not verify bytes.
function normalizeGigCompletionFile(url, userId, gigId) {
  const fileId = privateGigCompletionId(url, gigId);
  if (fileId) return privateGigCompletionReference(gigId, fileId);
  return getPublicUrl(gigCompletionKey(url, userId, gigId));
}

/** Verify an existing completion upload without fetching a caller-supplied URL. */
async function verifyGigCompletionFile(url, userId, gigId, includeMetadata = false) {
  const fileId = privateGigCompletionId(url, gigId);
  if (fileId) {
    const { file } = await readAuthorizedGigCompletionFile(gigId, userId, fileId);
    if (file.user_id !== userId) throw completionStorageError(400);
    const reference = privateGigCompletionReference(gigId, fileId);
    return includeMetadata ? { url: reference, mimeType: file.mime_type } : reference;
  }
  const key = gigCompletionKey(url, userId, gigId);
  const invalid = () => Object.assign(new Error('Choose proof files uploaded by you for this task.'), { statusCode: 400 });
  const same = (left, right) => String(left).toLowerCase() === String(right).toLowerCase();

  let file;
  if (key.startsWith('uploads/')) {
    const { data, error } = await require('../config/supabaseAdmin').from('File')
      .select('id, gig_id, file_size, mime_type').eq('user_id', userId).eq('file_path', key)
      .eq('file_type', 'gig_attachment').eq('file_context', 'gig_completion')
      .eq('processing_status', 'completed').eq('is_deleted', false).maybeSingle();
    if (error) throw Object.assign(new Error('Proof files could not be checked. Please retry.'), { statusCode: 503 });
    if (!data || (data.gig_id && !same(data.gig_id, gigId))) throw invalid();
    file = data;
  }

  let object;
  try {
    object = await s3Client.send(new HeadObjectCommand({ Bucket: S3_BUCKET, Key: key }),
      { abortSignal: AbortSignal.timeout(10000) });
  } catch (error) {
    if (error?.$metadata?.httpStatusCode === 404 || error?.name === 'NotFound' || error?.name === 'NoSuchKey') throw invalid();
    throw Object.assign(new Error('Proof files could not be checked. Please retry.'), { statusCode: 503 });
  }
  const mimeType = String(object.ContentType || '').split(';')[0].trim().toLowerCase();
  const category = categorizeFile(mimeType);
  if (!category || !Number.isSafeInteger(object.ContentLength) || object.ContentLength <= 0
    || object.ContentLength > MAX_FILE_SIZES[category]
    || (file && (Number(file.file_size) !== object.ContentLength || file.mime_type !== mimeType))) throw invalid();
  const reference = getPublicUrl(key);
  return includeMetadata ? { url: reference, mimeType } : reference;
}

async function uploadHomeTaskMedia(buffer, originalFilename, userId, taskId, mimeType) {
  const key = generateS3Key(`home-tasks/${taskId}`, originalFilename, userId);
  return uploadToS3(buffer, key, mimeType);
}

async function uploadReviewMedia(buffer, originalFilename, userId, mimeType) {
  const key = generateS3Key('reviews', originalFilename, userId);
  return uploadToS3(buffer, key, mimeType);
}

async function uploadListingMedia(buffer, originalFilename, userId, listingId, mimeType, opts) {
  const key = generateS3Key(`listings/${listingId}`, originalFilename, userId);
  return uploadToS3(buffer, key, mimeType, undefined, opts);
}

async function uploadGeneral(buffer, originalFilename, userId, folder, mimeType, opts) {
  const key = generateS3Key(folder, originalFilename, userId);
  return uploadToS3(buffer, key, mimeType, undefined, opts);
}

async function deleteFromS3(key, bucket = S3_BUCKET) {
  try {
    await s3Client.send(new DeleteObjectCommand({ Bucket: bucket, Key: key }));
    logger.info('S3 delete success', { key: keyForLog(key) });
    return true;
  } catch (err) {
    // A key that is already gone is deleted: AWS answers success, Supabase Storage answers NoSuchKey. Callers retry a
    // cleanup that stopped partway, and the keys it removed before stopping must not fail the retry.
    if (err.$metadata?.httpStatusCode === 404 && err.name === 'NoSuchKey') {
      logger.info('S3 delete: already absent', { key: keyForLog(key) });
      return true;
    }
    logger.error('S3 delete error', { key: keyForLog(key), error: err.message });
    return false;
  }
}

/** Every key under `prefix` last written before `before` (epoch ms), a page of up to 1000 at a time, however many there are. */
async function* pagesOfKeysWrittenBefore(prefix, before, bucket = S3_BUCKET) {
  let token;
  do {
    const page = await s3Client.send(new ListObjectsV2Command({ Bucket: bucket, Prefix: prefix, ContinuationToken: token }));
    yield (page.Contents || []).filter((object) => object.LastModified && object.LastModified.getTime() < before).map((object) => object.Key);
    token = page.IsTruncated ? page.NextContinuationToken : undefined;
  } while (token);
}

/** Keys under `prefix` last written before `before` (epoch ms), at most `limit` of them. */
async function listKeysWrittenBefore(prefix, before, limit = 1000, bucket = S3_BUCKET) {
  const keys = [];
  for await (const page of pagesOfKeysWrittenBefore(prefix, before, bucket)) {
    keys.push(...page);
    if (keys.length >= limit) break;
  }
  return keys.slice(0, limit);
}

async function getPresignedDownloadUrl(key, expiresIn = 3600) {
  return getSignedUrl(s3Client, new GetObjectCommand({ Bucket: S3_BUCKET, Key: key }), { expiresIn });
}

// An object's bytes as a stream, for the API to serve under its own address. With `range` (one HTTP byte range, as a
// Range header), storage may answer with just those bytes: contentRange then says which.
async function getObjectStream(key, bucket = S3_BUCKET, range, { abortSignal } = {}) {
  const response = await s3Client.send(new GetObjectCommand({ Bucket: bucket, Key: key, ...(range ? { Range: range } : {}) }), { abortSignal });
  const partial = Boolean(range) && response.$metadata?.httpStatusCode === 206 && response.ContentRange;
  return { body: response.Body, contentLength: response.ContentLength, contentRange: partial ? response.ContentRange : undefined };
}

async function getObjectAsString(key, bucket = S3_BUCKET) {
  const response = await s3Client.send(new GetObjectCommand({ Bucket: bucket, Key: key }));
  if (!response.Body) return '';

  if (typeof response.Body.transformToString === 'function') {
    return response.Body.transformToString();
  }

  const chunks = [];
  for await (const chunk of response.Body) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
  }
  return Buffer.concat(chunks).toString('utf8');
}

async function getPresignedUploadUrl(key, contentType, expiresIn = 300) {
  const cmd = new PutObjectCommand(
    buildPutObjectParams({ Bucket: S3_BUCKET, Key: key, ContentType: contentType })
  );
  const url = await getSignedUrl(s3Client, cmd, { expiresIn });
  return { uploadUrl: url, key, publicUrl: getPublicUrl(key) };
}

function isAllowedType(mimeType) {
  return ALL_ALLOWED_TYPES.includes(mimeType);
}

module.exports = {
  categorizeFile, generateS3Key, generateOpaqueS3Key, getPublicUrl, isPublicStorageUrl, publicFileKey, isAllowedType,
  uploadToS3, uploadProfilePicture, uploadGigMedia,
  chatFileStorageReference, chatFileObjectMetadata, removeDeletedChatFile,
  verifyGigCompletionFile, normalizeGigCompletionFile,
  privateGigCompletionReference, privateGigCompletionKey, preparePrivateGigCompletionFile,
  uploadPrivateGigCompletionFile, downloadPrivateGigCompletionFile, removePrivateGigCompletionFile,
  createPrivateGigCompletionFile, readAuthorizedGigCompletionFile,
  uploadHomeTaskMedia, uploadReviewMedia, uploadListingMedia, uploadGeneral,
  deleteFromS3, listKeysWrittenBefore, pagesOfKeysWrittenBefore, getPresignedDownloadUrl, getObjectStream, getObjectAsString, getPresignedUploadUrl,
  ALL_ALLOWED_TYPES, ALLOWED_IMAGE_TYPES, ALLOWED_VIDEO_TYPES, ALLOWED_DOC_TYPES, MAX_FILE_SIZES,
};
