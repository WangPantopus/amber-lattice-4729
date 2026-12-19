'use strict';

/**
 * The 60-second catalog importer (Wave D). Mounted on /api/businesses before routes/businesses.js; everything is under
 * /:businessId/catalog/import, for someone on the business's team who may edit its catalog (catalog.edit):
 *
 *   POST /url                    { url }              a website, read without AI when it can be
 *   POST /photos                 multipart `files`    1–6 photos of a menu or price list, or one PDF
 *   POST /csv                    multipart `file`     a CSV from Square, Shopify, Toast, Clover or any sheet
 *   GET  /templates                                   the starter lists, the business's own trade first
 *   POST /template               { template_key }     one of them
 *   GET  /jobs/:jobId                                 an import's progress, then its items to review
 *   POST /jobs/:jobId/publish                         the reviewed items, into the catalog
 *
 * Uploads are held in memory for the read and never written anywhere (services/catalogImport).
 */

const express = require('express');
const multer = require('multer');
const rateLimit = require('express-rate-limit');
const verifyToken = require('../middleware/verifyToken');
const logger = require('../utils/logger');
const { actingForBusiness } = require('../services/businessActing');
const importer = require('../services/catalogImport');
const { ImportError, invalid } = require('../services/catalogImport/errors');
const { BUSINESS_KINDS } = require('../services/catalogImport/normalize');
const { MAX_PHOTOS, MAX_PDF_BYTES } = require('../services/catalogImport/visionExtractor');
const csv = require('../services/catalogImport/csvImporter');

const router = express.Router();
const BASE = '/:businessId/catalog/import';
const MB = 1024 * 1024;

const limiter = (windowMs, limit) => rateLimit({
  windowMs, limit, standardHeaders: 'draft-7', legacyHeaders: false,
  keyGenerator: (req) => `${req.user.id}:${req.params.businessId}`,
  handler: (req, res) => {
    const seconds = Math.max(1, Math.ceil(((req.rateLimit?.resetTime?.getTime() || Date.now() + windowMs) - Date.now()) / 1000));
    res.set('Retry-After', String(seconds));
    res.status(429).json({ error: 'Too many requests. Please try again shortly.', code: 'RATE_LIMITED', details: { retry_after_seconds: seconds } });
  },
});
const startLimiter = limiter(10 * 60_000, 30);
const publishLimiter = limiter(10 * 60_000, 20);
const readLimiter = limiter(60_000, 120);

function sendError(req, res, err) {
  if (err instanceof ImportError) {
    const details = { ...err.details, ...(err.suggested.length ? { suggested_lanes: err.suggested } : {}) };
    return res.status(err.status).json({
      error: err.message, code: err.code, ...(err.field ? { field: err.field } : {}), ...(Object.keys(details).length ? { details } : {}),
    });
  }
  logger.error('Catalog import route failed', { businessId: req.params.businessId, path: req.route?.path, error: err.message });
  return res.status(503).json({ error: "That didn't go through. Please try again.", code: 'UNAVAILABLE' });
}

async function editsCatalog(req, res, next) {
  const acting = await actingForBusiness({ businessUserId: req.params.businessId, actorUserId: req.user.id, permission: 'catalog.edit' });
  if (!acting.ok) return res.status(acting.status).json({ error: acting.error, code: acting.code });
  return next();
}
const team = [verifyToken, editsCatalog];

const answer = (run) => async (req, res) => {
  try { await run(req, res); } catch (err) { sendError(req, res, err); }
};
const who = (req) => ({ businessId: req.params.businessId, actorUserId: req.user.id });
const bodyOf = (req) => (req.body && typeof req.body === 'object' ? req.body : {});
const start = (res, { status, job }) => res.status(status).json({ job });

function hintOf(req) {
  const hint = bodyOf(req).hint_business_kind;
  if (hint === undefined || hint === null || hint === '') return null;
  if (!BUSINESS_KINDS.includes(hint)) throw invalid('hint_business_kind', "That isn't a kind of business we know.");
  return hint;
}

// ── Uploads ──────────────────────────────────────────────────

// Photos are in memory while they are read, 48 MB at most for one import: this many at once, process-wide.
const MAX_UPLOADS = 4;
let uploads = 0;

/** A place for one upload, held from its first byte until its import has ended. Once given back, nothing happens again. */
function uploadPlace(req, res, next) {
  if (uploads >= MAX_UPLOADS) {
    res.set('Retry-After', '10');
    return res.status(503).json({ error: "We're reading a lot of menus right now. Try again in a moment.", code: 'IMPORT_BUSY', details: { retry_after_seconds: 10 } });
  }
  uploads += 1;
  let held = true;
  req.releaseUpload = () => { if (held) { held = false; uploads -= 1; } };
  res.on('close', () => { if (!req.importRunning) req.releaseUpload(); });
  return next();
}

/** The request's files in `req.files`, in memory; `field` is the form's name for them ("files[]" is taken too). */
function receive(field, { count, bytes, tooMany, tooLarge }) {
  const upload = multer({
    storage: multer.memoryStorage(),
    limits: { fieldNameSize: 100, fieldNestingDepth: 3, fieldArrayIndexLimit: 32, fieldSize: 1000, fields: 5, files: count, fileSize: bytes, parts: count + 5 },
    fileFilter: (req, file, done) => done([field, `${field}[]`].includes(file.fieldname) ? null : invalid(field, `Send the file as "${field}".`), true),
  }).any();
  return (req, res, next) => upload(req, res, (err) => {
    if (!err) { req.files ||= []; return next(); }
    if (err instanceof ImportError) return sendError(req, res, err);
    if (err.code === 'LIMIT_FILE_SIZE') return sendError(req, res, invalid(field, tooLarge, { status: 413, details: { max_bytes: bytes } }));
    if (['LIMIT_FILE_COUNT', 'LIMIT_PART_COUNT'].includes(err.code)) return sendError(req, res, invalid(field, tooMany, { details: { max_files: count } }));
    return sendError(req, res, invalid(field, "That upload didn't arrive whole. Please try again."));
  });
}
const receivePhotos = receive('files', {
  count: MAX_PHOTOS, bytes: MAX_PDF_BYTES, tooMany: `Send up to ${MAX_PHOTOS} photos at a time.`,
  tooLarge: 'That file is too large. Photos can be up to 8 MB and a PDF up to 10 MB.',
});
const receiveCsv = receive('file', {
  count: 1, bytes: csv.MAX_BYTES, tooMany: 'Send one CSV file.', tooLarge: `That file is over ${csv.MAX_BYTES / MB} MB. Split it and upload the parts one at a time.`,
});

/** Runs an upload's import and keeps its place until the import has ended, not only until the answer is sent. */
async function withUpload(req, res, run) {
  req.importRunning = true;
  let done = null;
  try {
    const result = await run();
    done = result.done;
    start(res, result);
  } finally {
    Promise.resolve(done).finally(() => req.releaseUpload());
  }
}

// ── Routes ───────────────────────────────────────────────────

router.post(`${BASE}/url`, ...team, startLimiter, answer(async (req, res) => {
  start(res, await importer.startUrlImport({ ...who(req), url: bodyOf(req).url, hint: hintOf(req) }));
}));

router.post(`${BASE}/photos`, ...team, startLimiter, uploadPlace, receivePhotos, answer((req, res) => withUpload(req, res,
  async () => importer.startVisionImport({ ...who(req), files: req.files, hint: hintOf(req) }))));

router.post(`${BASE}/csv`, ...team, startLimiter, uploadPlace, receiveCsv, answer((req, res) => withUpload(req, res, async () => {
  if (!req.files.length || !req.files[0].buffer.length) throw invalid('file', 'Choose a CSV file.');
  return importer.startFileImport({ ...who(req), file: req.files[0] });
})));

router.get(`${BASE}/templates`, ...team, readLimiter, answer(async (req, res) => { res.json(await importer.getTemplates(who(req))); }));

router.post(`${BASE}/template`, ...team, startLimiter, answer(async (req, res) => {
  start(res, await importer.startTemplateImport({ ...who(req), templateKey: bodyOf(req).template_key }));
}));

router.get(`${BASE}/jobs/:jobId`, ...team, readLimiter, answer(async (req, res) => {
  res.set('Cache-Control', 'no-store');
  res.json(await importer.getJob({ businessId: req.params.businessId, jobId: req.params.jobId }));
}));

router.post(`${BASE}/jobs/:jobId/publish`, ...team, publishLimiter, answer(async (req, res) => {
  res.json(await importer.publishJob({ ...who(req), jobId: req.params.jobId, body: bodyOf(req) }));
}));

module.exports = router;
