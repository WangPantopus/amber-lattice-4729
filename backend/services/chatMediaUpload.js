const fs = require('node:fs');
const fsp = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const { Transform } = require('node:stream');
const { pipeline } = require('node:stream/promises');
const multer = require('multer');
const s3 = require('./s3Service');
const sharp = require('sharp');
const { cleanUploadedPhoto, cleanUploadedMedia } = require('./photoMetadata');
const { videoFileDetails } = require('./videoMetadata');
const logger = require('../utils/logger');

const MAX_BATCH_BYTES = 250 * 1024 * 1024;
// An upload in progress is a stream to this disk: a slow phone may take minutes, and four at once used to keep everyone
// else out for as long. What they declare together stays under what the disk can hold.
const MAX_ACTIVE = 24;
const MAX_PER_USER = 2;
const MAX_ACTIVE_BYTES = 2 * 1024 * 1024 * 1024;
const PREFIX = 'pantopus-chat-media-';
let active = 0;
let activeBytes = 0;
const activeByUser = new Map();
let imageProcessor = Promise.resolve();

async function processImage(work, signal) {
  const previous = imageProcessor;
  let release;
  imageProcessor = new Promise(resolve => { release = resolve; });
  await previous;
  try { signal.throwIfAborted(); return await work(); }
  finally { release(); }
}

/** A name as others will see it: no control or text-direction characters (they can disguise a type), and a length that fits. */
function cleanName(original) {
  const name = String(original || '').normalize('NFC')
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u001f\u007f\u200e\u200f\u202a-\u202e\u2066-\u2069]/g, '').trim() || 'attachment';
  const ext = path.extname(name).slice(0, 16);
  return Array.from(path.basename(name, path.extname(name))).slice(0, 150).join('') + ext;
}

function uploadError(message, status = 400, code = 'CHAT_UPLOAD_INVALID') {
  return Object.assign(new Error(message), { status, code });
}

async function expireAbandonedDirectories() {
  // Only this uploader's private directories, older than any allowed request.
  // Live processes may share tmpdir, so never clean recent requests on startup.
  for (const name of await fsp.readdir(os.tmpdir())) {
    if (!name.startsWith(PREFIX)) continue;
    const dir = path.join(os.tmpdir(), name);
    const stat = await fsp.lstat(dir).catch(() => null);
    if (stat?.isDirectory() && stat.uid === process.getuid?.()
      && Date.now() - stat.mtimeMs > 24 * 60 * 60 * 1000) await fsp.rm(dir, { recursive: true, force: true });
  }
}

module.exports = function chatMediaUpload({ validateFileMime }) {
  expireAbandonedDirectories().catch(() => logger.warn('Chat temporary upload cleanup deferred'));

  const storage = {
    _handleFile(req, file, callback) {
      const context = req.chatUpload;
      const filename = crypto.randomUUID();
      const destination = path.join(context.directory, filename);
      const category = s3.categorizeFile(file.mimetype) || 'document';
      const maxBytes = s3.MAX_FILE_SIZES[category];
      let size = 0;
      const bounded = new Transform({ transform(chunk, encoding, done) {
        size += chunk.length;
        context.bytes += chunk.length;
        if (size > maxBytes || context.bytes > MAX_BATCH_BYTES) {
          return done(uploadError('These attachments exceed the upload size limit.', 413, 'CHAT_UPLOAD_TOO_LARGE'));
        }
        done(null, chunk);
      } });
      const write = pipeline(file.stream, bounded, fs.createWriteStream(destination, { flags: 'wx', mode: 0o600 }),
        { signal: context.controller.signal });
      context.work.add(write);
      write.then(() => callback(null, { path: destination, filename, size }), callback)
        .finally(() => context.work.delete(write));
    },
    _removeFile(_req, file, callback) {
      if (!file.path) return callback(null);
      fs.unlink(file.path, (error) => callback(error?.code === 'ENOENT' ? null : error));
    },
  };
  // Names arrive as the phone wrote them. Without the charset, "Résumé.pdf" was stored as "RÃ©sumÃ©.pdf".
  const multipart = multer({ storage, defParamCharset: 'utf8',
    limits: { fieldNameSize: 100, fieldNestingDepth: 3, fieldArrayIndexLimit: 32,
      fileSize: 100 * 1024 * 1024, files: 10, fields: 8, parts: 18, fieldSize: 32768 },
    fileFilter: (_req, file, done) => done(s3.isAllowedType(file.mimetype)
      ? null : uploadError('Choose a supported attachment type.'), true),
  }).array('files', 10);

  function fail(req, res, error) {
    req.chatUpload?.controller.abort();
    if (res.destroyed || res.headersSent) return;
    const sizeError = error.code === 'LIMIT_FILE_SIZE';
    const unavailable = ['ENOSPC', 'EMFILE', 'ENFILE', 'EACCES', 'EIO'].includes(error.code);
    const status = error.status || (sizeError ? 413 : unavailable ? 503 : 400);
    res.status(status).json({ error: sizeError ? 'This attachment exceeds the file size limit.'
      : unavailable ? 'Attachment storage is temporarily unavailable. Please retry.' : error.message,
      code: sizeError ? 'CHAT_UPLOAD_TOO_LARGE' : error.code || 'CHAT_UPLOAD_INVALID' });
  }

  async function receive(req, res, next) {
    const userId = req.user.id;
    const declared = Math.min(Number(req.headers['content-length']) || MAX_BATCH_BYTES, MAX_BATCH_BYTES);
    if (active >= MAX_ACTIVE || activeBytes + declared > MAX_ACTIVE_BYTES || (activeByUser.get(userId) || 0) >= MAX_PER_USER) {
      return res.status(429).set('Retry-After', '2').json({ error: 'Attachments are busy. Please retry shortly.',
        code: 'CHAT_UPLOAD_BUSY', retryAfter: 2 });
    }
    active += 1;
    activeBytes += declared;
    activeByUser.set(userId, (activeByUser.get(userId) || 0) + 1);
    const context = { controller: new AbortController(), bytes: 0, work: new Set(), directory: null };
    req.chatUpload = context;
    let released = false;
    let timer;
    const release = () => {
      if (released) return;
      released = true;
      clearTimeout(timer);
      context.controller.abort();
      active -= 1;
      activeBytes -= declared;
      const count = (activeByUser.get(userId) || 1) - 1;
      if (count) activeByUser.set(userId, count); else activeByUser.delete(userId);
      Promise.allSettled([...context.work]).then(() => context.directory
        ? fsp.rm(context.directory, { recursive: true, force: true }) : null)
        .catch(() => logger.warn('Chat temporary upload cleanup deferred'));
    };
    res.once('finish', release);
    res.once('close', release);
    req.once('aborted', release);
    try {
      context.directory = await fsp.mkdtemp(path.join(os.tmpdir(), PREFIX));
      await fsp.chmod(context.directory, 0o700);
      if (released) { await fsp.rm(context.directory, { recursive: true, force: true }); return; }
      timer = setTimeout(() => {
        fail(req, res, uploadError('The upload timed out. Please retry.', 408, 'CHAT_UPLOAD_TIMEOUT'));
      }, 10 * 60 * 1000).unref();
      multipart(req, res, (error) => error ? fail(req, res, error) : next());
    } catch (error) {
      logger.warn('Chat temporary upload setup failed', { errorCode: error.code });
      fail(req, res, uploadError('Attachments are temporarily unavailable. Please retry.', 503, 'CHAT_UPLOAD_UNAVAILABLE'));
    }
  }

  /**
   * What a file is called isn't always what it is: Android labels an iPhone's .mov as MP4, and many a saved .jpg is a PNG
   * or WebP. A photo that is another kind of photo, or a video another kind of video, goes as what its own bytes say it
   * is, if that is a kind we take. Anything else that isn't what it says is refused, as before.
   */
  async function settleType(file) {
    const result = await validateFileMime(file);
    if (result.valid) return;
    // An .m4v is an MP4 under Apple's name.
    const actual = result.detected === 'video/x-m4v' ? 'video/mp4' : result.detected;
    const kind = s3.categorizeFile(file.mimetype);
    if (!['image', 'video'].includes(kind) || !actual || s3.categorizeFile(actual) !== kind) {
      throw uploadError(`“${file.originalname}” can't be sent: it isn't the kind of file it says it is, or it's damaged.`);
    }
    file.mimetype = actual;
  }

  async function prepare(req, res, next) {
    try {
      for (const file of req.files || []) {
        req.chatUpload.controller.signal.throwIfAborted();
        file.originalname = cleanName(file.originalname);
        await settleType(file);
        // Photos (at most the image size limit) are stored without their metadata, or refused: never with
        // retained metadata or as an unprocessed original. An iPhone HEIC becomes a JPEG (services/photoMetadata.js).
        if (file.mimetype.startsWith('image/')) {
          await processImage(async () => {
            const photo = { buffer: await fsp.readFile(file.path), mimetype: file.mimetype, originalname: file.originalname };
            await cleanUploadedPhoto(photo, { limitInputPixels: 64 * 1024 * 1024 });
            req.chatUpload.controller.signal.throwIfAborted();
            await fsp.writeFile(file.path, photo.buffer);
            Object.assign(file, { mimetype: photo.mimetype, originalname: photo.originalname, size: photo.buffer.length });
            // As stored: already turned upright, so width is what a person sees as width.
            const { width, height, pageHeight } = await sharp(photo.buffer).metadata();
            file.details = width && height ? { width, height: pageHeight || height } : {};
          }, req.chatUpload.controller.signal);
          if (file.size > s3.MAX_FILE_SIZES.image) throw uploadError('This image exceeds the file size limit.', 413, 'CHAT_UPLOAD_TOO_LARGE');
        } else if (file.mimetype.startsWith('video/')) {
          // Likewise a video, which is overwritten where it sits on disk: it keeps its size (services/videoMetadata.js).
          await cleanUploadedMedia(file, { signal: req.chatUpload.controller.signal });
          file.details = await videoFileDetails(file.path);
        }
        const hash = crypto.createHash('sha256');
        const hashing = pipeline(fs.createReadStream(file.path), hash, { signal: req.chatUpload.controller.signal });
        req.chatUpload.work.add(hashing);
        try { await hashing; file.sha256 = hash.digest('hex'); } finally { req.chatUpload.work.delete(hashing); }
      }
      next();
    } catch (error) { fail(req, res, error); }
  }

  return { receive, prepare };
};

