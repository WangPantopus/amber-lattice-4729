const express = require('express');
const router = express.Router();
const crypto = require('crypto');
const path = require('path');
const rateLimit = require('express-rate-limit');
const supabaseAdmin = require('../config/supabaseAdmin');
const verifyToken = require('../middleware/verifyToken');
const validate = require('../middleware/validate');
const Joi = require('joi');
const logger = require('../utils/logger');
const { clientIpKey } = require('../utils/clientIpKey');
const { checkHomePermission } = require('../utils/homePermissions');
const s3 = require('../services/s3Service');
const businessVerificationStorage = require('../services/businessVerificationStorage');
const mailPrivateMedia = require('../services/mailPrivateMedia');
// Photos are stored without their metadata (location, camera, time taken), or refused.
const { removeUploadedMediaMetadata } = require('../services/photoMetadata');
const { createDiskUpload, readFileBuffer, fileUploadBody, hashUploadedFile } = require('../services/diskUploadStorage');
const { validateFileMime, mimeRefusalMessage } = require('./upload');

const filesUploadLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 60,
  keyGenerator: (req) => req.user?.id || clientIpKey(req),
  message: { error: 'Too many file uploads. Please try again shortly.' },
  standardHeaders: true,
  legacyHeaders: false,
});

async function validateUploadedFileMime(req, res, next) {
  if (!req.file) return next();
  try {
    const result = await validateFileMime(req.file);
    if (!result.valid) {
      logger.warn('MIME type mismatch rejected on /api/files', {
        originalname: req.file.originalname,
        declared: result.declared,
        detected: result.detected,
      });
      return res.status(400).json({ error: mimeRefusalMessage(req.file, result) });
    }
    return next();
  } catch (err) {
    logger.error('File MIME validation error on /api/files', { error: err.message });
    return res.status(500).json({ error: 'File validation failed' });
  }
}

// Try to load sharp for image processing
let sharp;
try {
  sharp = require('sharp');
} catch (err) {
  logger.warn('Sharp not installed - image processing disabled');
}

// ============ CONFIGURATION ============

const FILE_TYPES = {
  IMAGE: {
    mimeTypes: ['image/jpeg', 'image/png', 'image/gif', 'image/webp', 'image/heic', 'image/heif'],
    extensions: ['.jpg', '.jpeg', '.png', '.gif', '.webp', '.heic', '.heif'],
    maxSize: 10 * 1024 * 1024, // 10MB
    bucket: 'public'
  },
  VIDEO: {
    mimeTypes: ['video/mp4', 'video/quicktime', 'video/x-msvideo', 'video/webm'],
    extensions: ['.mp4', '.mov', '.avi', '.webm'],
    maxSize: 100 * 1024 * 1024, // 100MB
    bucket: 'public'
  },
  DOCUMENT: {
    mimeTypes: ['application/pdf', 'application/msword', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', 'text/plain'],
    extensions: ['.pdf', '.doc', '.docx', '.txt'],
    maxSize: 25 * 1024 * 1024, // 25MB
    bucket: 'private'
  },
  AUDIO: {
    mimeTypes: ['audio/webm', 'audio/mp4', 'audio/x-m4a', 'audio/m4a', 'audio/wav', 'audio/mpeg', 'audio/aac'],
    extensions: ['.webm', '.m4a', '.mp4', '.wav', '.mp3', '.aac'],
    maxSize: 5 * 1024 * 1024, // 5MB
    bucket: 'private'
  }
};

const THUMBNAIL_SIZES = {
  small: { width: 150, height: 150 },
  medium: { width: 400, height: 400 },
  large: { width: 800, height: 800 }
};

// ============ VALIDATION SCHEMAS ============

const uploadProfilePictureSchema = Joi.object({
  description: Joi.string().max(500).optional()
});

const uploadPortfolioSchema = Joi.object({
  category: Joi.string().max(100).optional(), // e.g., 'plumbing', 'photography', 'cooking'
  title: Joi.string().max(255).optional(),
  description: Joi.string().max(1000).optional(),
  tags: Joi.array().items(Joi.string()).optional(),
  displayOrder: Joi.number().integer().min(0).optional(),
  client_request_id: Joi.string().uuid().optional()
});

const uploadHomeFileSchema = Joi.object({
  fileType: Joi.string().valid('home_photo', 'home_video', 'home_document').required(),
  visibility: Joi.string().valid('public', 'private').default('public'),
  title: Joi.string().max(255).optional(),
  description: Joi.string().max(1000).optional(),
  category: Joi.string().max(100).optional() // e.g., 'wifi_info', 'house_rules', 'maintenance_receipt'
});

// Existing clients send purpose names; File.file_type stores the broader
// canonical category. Keep the purpose in its existing file_context column.
const STANDALONE_FILE_PURPOSES = {
  general: 'other', voice_postscript: 'other', business_verification: 'other',
  gig_photo: 'gig_attachment', gig_completion: 'gig_attachment',
  mailbox_unboxing: 'mailbox_attachment',
  // A picture on a person's profile shelf (services/profilePage/shelf.js). Kept as `other`, a kind the public
  // portfolio grid never lists.
  profile_shelf: 'other',
  // A photo on a private request (Real-World Dispatch): invited businesses see it by its address, which must not
  // name who took it (services/dispatch/scope.js only takes photos uploaded this way).
  dispatch_photo: 'other',
};
// Kinds of standalone upload shown to other people by their address (a task's photos, a post's media, a profile's
// pictures). Some apps send these without a visibility, which reads as private, so a kind outside this list decides
// whether a private upload is kept out of shared caches (s3Service privateFile), never the visibility alone.
const SHOWN_TO_OTHERS = new Set([
  'profile_picture', 'post_image', 'post_video', 'gig_attachment', 'gig_photo',
  'portfolio_image', 'portfolio_video', 'profile_shelf',
]);
const standaloneUploadSchema = Joi.object({
  file_type: Joi.string().valid(
    'profile_picture', 'post_image', 'post_video', 'gig_attachment',
    'home_document', 'home_photo', 'home_video', 'chat_file', 'mailbox_attachment',
    'portfolio_image', 'portfolio_video', 'portfolio_document', 'resume', 'certification', 'other',
    ...Object.keys(STANDALONE_FILE_PURPOSES),
  ).default('general'),
  visibility: Joi.string().valid('public', 'private').default('private'),
});

// ============ MULTER CONFIGURATION (DISK-BACKED STREAMING) ============

const fileFilter = (req, file, cb) => {
  const ext = path.extname(file.originalname).toLowerCase();
  const mime = file.mimetype.toLowerCase();
  
  let isAllowed = false;
  for (const [category, config] of Object.entries(FILE_TYPES)) {
    if (config.mimeTypes.includes(mime) && config.extensions.includes(ext)) {
      isAllowed = true;
      req.fileCategory = category;
      break;
    }
  }
  
  if (!isAllowed) {
    return cb(new Error(`File type not allowed: ${mime} (${ext})`), false);
  }
  
  cb(null, true);
};

const upload = createDiskUpload({
  fileFilter,
  maxBytesForFile: (_req, file) => {
    const category = getFileCategory(file.mimetype);
    return category ? FILE_TYPES[category]?.maxSize : 25 * 1024 * 1024;
  },
  limits: { fieldNameSize: 100, fieldNestingDepth: 3, fieldArrayIndexLimit: 32,
    fileSize: 100 * 1024 * 1024, // 100MB max (videos; per-category limit enforced while streaming)
    files: 10, fields: 32, parts: 42, fieldSize: 32768
  },
});

// ============ HELPER FUNCTIONS ============

const generateFilename = (originalFilename, userId) => {
  const ext = path.extname(originalFilename).toLowerCase();
  const timestamp = Date.now();
  const random = crypto.randomBytes(8).toString('hex');
  return `${userId}_${timestamp}_${random}${ext}`;
};

const getFileCategory = (mimeType) => Object.entries(FILE_TYPES)
  .find(([, config]) => config.mimeTypes.includes(mimeType.toLowerCase()))?.[0] || null;

const validateFileSize = (fileSize, category) => {
  const config = FILE_TYPES[category];
  if (!config) return { valid: false, error: 'Unknown file category' };
  
  if (fileSize > config.maxSize) {
    return {
      valid: false,
      error: `File size (${(fileSize / 1024 / 1024).toFixed(2)}MB) exceeds limit (${(config.maxSize / 1024 / 1024).toFixed(2)}MB)`
    };
  }
  
  return { valid: true };
};

const checkStorageQuota = async (userId, fileSize) => {
  const { data, error } = await supabaseAdmin.rpc('can_upload_file', {
    p_user_id: userId,
    p_file_size: fileSize
  });
  
  if (error) {
    logger.error('Error checking quota', { error: error.message, userId });
    throw new Error('Failed to check storage quota');
  }
  
  if (!data.canUpload) {
    throw new Error(data.reason || 'Storage quota exceeded');
  }
  
  return data;
};

const uploadToSupabase = async (buffer, filePath, bucketName, contentType) => {
  const { data, error } = await supabaseAdmin.storage
    .from(bucketName)
    .upload(filePath, buffer, {
      contentType: contentType,
      upsert: false
    });
  
  if (error) {
    logger.error('Supabase upload error', { error: error.message, filePath, bucketName });
    throw new Error(`Upload failed: ${error.message}`);
  }
  
  return data;
};

const getPublicUrl = (bucketName, filePath) => {
  const { data } = supabaseAdmin.storage
    .from(bucketName)
    .getPublicUrl(filePath);
  
  return data.publicUrl;
};

const getSignedUrl = async (bucketName, filePath, expiresIn = 3600) => {
  const { data, error } = await supabaseAdmin.storage
    .from(bucketName)
    .createSignedUrl(filePath, expiresIn);
  
  if (error) {
    throw new Error(`Failed to create signed URL: ${error.message}`);
  }
  
  return data.signedUrl;
};

const processImage = async (buffer, filename) => {
  if (!sharp) {
    return { processed: buffer, thumbnails: {}, metadata: null };
  }
  
  try {
    const metadata = await sharp(buffer).metadata();
    
    const processed = await sharp(buffer)
      .resize(4096, 4096, { fit: 'inside', withoutEnlargement: true })
      .webp({ quality: 85 })
      .toBuffer();
    
    const thumbnails = {};
    for (const [sizeName, dimensions] of Object.entries(THUMBNAIL_SIZES)) {
      thumbnails[sizeName] = await sharp(buffer)
        .resize(dimensions.width, dimensions.height, { fit: 'cover' })
        .webp({ quality: 80 })
        .toBuffer();
    }
    
    return {
      processed,
      thumbnails,
      metadata: {
        width: metadata.width,
        height: metadata.height,
        format: metadata.format
      }
    };
  } catch (err) {
    logger.error('Image processing error', { error: err.message, filename });
    return { processed: buffer, thumbnails: {}, metadata: null };
  }
};

const deleteFromSupabase = async (bucketName, filePath) => {
  const { error } = await supabaseAdmin.storage
    .from(bucketName)
    .remove([filePath]);
  
  if (error) {
    logger.error('Supabase delete error', { error: error.message, filePath, bucketName });
    throw new Error(`Delete failed: ${error.message}`);
  }
};

// ============ USER PROFILE PICTURE ROUTES ============

/**
 * POST /api/files/profile-picture
 * Upload user profile picture
 */
router.post('/profile-picture', verifyToken, filesUploadLimiter, upload.single('file'), validateUploadedFileMime, removeUploadedMediaMetadata, async (req, res) => {
  try {
    if (!req.file) {
      return res.status(400).json({ error: 'No file provided' });
    }
    
    const userId = req.user.id;
    const file = req.file;
    
    // Must be an image
    const category = getFileCategory(file.mimetype);
    if (category !== 'IMAGE') {
      return res.status(415).json({ error: 'Profile picture must be an image' });
    }
    
    const sizeValidation = validateFileSize(file.size, category);
    if (!sizeValidation.valid) {
      return res.status(413).json({ error: sizeValidation.error });
    }
    
    await checkStorageQuota(userId, file.size);
    
    const filename = generateFilename(file.originalname, userId);
    const ext = path.extname(file.originalname).toLowerCase();
    const folderPath = `profiles/${userId}`;
    const filePath = `${folderPath}/${filename}`;
    
    // Process image
    const { processed, thumbnails, metadata } = await processImage(await readFileBuffer(file), filename);
    
    // Upload main image
    await uploadToSupabase(processed, filePath, 'public', file.mimetype);
    
    const fileUrl = getPublicUrl('public', filePath);
    
    // Upload thumbnails
    const thumbnailUrls = {};
    for (const [sizeName, thumbBuffer] of Object.entries(thumbnails)) {
      const thumbFilename = `thumb_${sizeName}_${filename.replace(ext, '.webp')}`;
      const thumbPath = `${folderPath}/thumbnails/${thumbFilename}`;
      
      try {
        await uploadToSupabase(thumbBuffer, thumbPath, 'public', 'image/webp');
        thumbnailUrls[sizeName] = getPublicUrl('public', thumbPath);
      } catch (err) {
        logger.warn('Thumbnail upload failed', { error: err.message, sizeName });
      }
    }
    
    // Save to database
    const { data: savedFile, error: dbError } = await supabaseAdmin
      .from('File')
      .insert({
        user_id: userId,
        filename: filename,
        original_filename: file.originalname,
        file_path: filePath,
        file_url: fileUrl,
        file_size: processed.length,
        mime_type: file.mimetype,
        file_extension: ext,
        file_type: 'profile_picture',
        visibility: 'public',
        metadata: {
          width: metadata?.width,
          height: metadata?.height,
          thumbnails: thumbnailUrls
        },
        processing_status: 'completed'
      })
      .select()
      .single();
    
    if (dbError) {
      await deleteFromSupabase('public', filePath);
      logger.error('Database insert error', { error: dbError.message, userId });
      return res.status(500).json({ error: 'Failed to save file record' });
    }
    
    // Update user's profile_picture_url (assuming you add this column to User table)
    await supabaseAdmin
      .from('User')
      .update({ 
        profile_picture_url: fileUrl,
        updated_at: new Date().toISOString()
      })
      .eq('id', userId);
    
    logger.info('Profile picture uploaded', { fileId: savedFile.id, userId });
    
    res.status(201).json({
      message: 'Profile picture uploaded successfully',
      file: {
        id: savedFile.id,
        url: fileUrl,
        thumbnails: thumbnailUrls,
        width: metadata?.width,
        height: metadata?.height
      }
    });
    
  } catch (err) {
    logger.error('Profile picture upload error', { error: err.message });
    res.status(500).json({ error: 'Failed to upload profile picture' });
  }
});

/**
 * POST /api/files/portfolio
 * Upload portfolio/skills showcase file
 */
router.post('/portfolio', verifyToken, filesUploadLimiter, upload.single('file'), validate(uploadPortfolioSchema), validateUploadedFileMime, removeUploadedMediaMetadata, async (req, res) => {
  try {
    if (!req.file) {
      return res.status(400).json({ error: 'No file provided' });
    }
    
    const { category, title, description, tags, displayOrder, client_request_id: requestId } = req.body;
    // A purpose the standalone upload owns is never taken as a free category here: it would mark a file kept under
    // an address that carries its uploader's id as one of those (a request's photo must name nobody).
    if (category && Object.hasOwn(STANDALONE_FILE_PURPOSES, String(category))) {
      return res.status(400).json({ error: "That category can't be used here." });
    }
    const userId = req.user.id;
    const file = req.file;

    // A retry keeps both its File identity and object names. The payload hash prevents
    // concurrent reuse of a key for different bytes/metadata from overwriting the winner.
    const fileId = requestId ? crypto.createHash('sha256')
      .update(`pantopus:portfolio:v1:${userId.toLowerCase()}:${requestId.toLowerCase()}`)
      .digest('hex').slice(0, 32) : null;
    const fileSha = fileId ? (await hashUploadedFile(file, crypto.createHash('sha256'))).digest('hex') : null;
    const fingerprint = fileId ? crypto.createHash('sha256').update(JSON.stringify({
      sha256: fileSha,
      filename: file.originalname, mimeType: file.mimetype,
      category: category || null, title: title || null, description: description || null,
      tags: tags || [], displayOrder: displayOrder || 0,
    })).digest('hex') : null;
    const readExisting = async () => {
      const { data, error } = await supabaseAdmin.from('File').select('*').eq('id', fileId).maybeSingle();
      if (error) throw error;
      return data;
    };
    const answer = (saved) => {
      if (fileId && (saved.is_deleted || saved.metadata?.upload_fingerprint !== fingerprint)) {
        return res.status(409).json({ error: 'This upload request was already used. Add the item again.', code: 'PORTFOLIO_REQUEST_REUSED' });
      }
      const { upload_fingerprint: _fingerprint, ...metadata } = saved.metadata || {};
      return res.status(201).json({ message: 'Portfolio file uploaded successfully', file: {
        id: saved.id, url: saved.file_url, type: saved.file_type,
        thumbnails: metadata.thumbnails || {}, metadata,
      } });
    };
    if (fileId) {
      const existing = await readExisting();
      if (existing) return answer(existing);
    }
    
    const fileCategory = getFileCategory(file.mimetype);
    if (!fileCategory) {
      return res.status(415).json({ error: 'Unsupported file type' });
    }
    
    const sizeValidation = validateFileSize(file.size, fileCategory);
    if (!sizeValidation.valid) {
      return res.status(413).json({ error: sizeValidation.error });
    }
    
    await checkStorageQuota(userId, file.size);

    const ext = path.extname(file.originalname).toLowerCase();
    const objectKey = (folder, extension) => fileId
      ? `${folder}/${userId}/${fileId}/${fingerprint}${extension}`
      : s3.generateS3Key(folder, file.originalname.replace(ext, extension), userId);
    const uploadedKeys = [];

    let processedBuffer = null;
    let imageMetadata = null;
    let thumbnailUrls = {};

    // Process if image
    if (fileCategory === 'IMAGE') {
      const { processed, thumbnails, metadata } = await processImage(await readFileBuffer(file), file.originalname);
      processedBuffer = processed;
      imageMetadata = metadata;

      // Upload thumbnails to S3
      for (const [sizeName, thumbBuffer] of Object.entries(thumbnails)) {
        try {
          const key = objectKey(`portfolio/thumbnails/${sizeName}`, '.webp');
          const thumbResult = await s3.uploadToS3(
            thumbBuffer,
            key,
            'image/webp'
          );
          uploadedKeys.push(key);
          thumbnailUrls[sizeName] = thumbResult.url;
        } catch (err) {
          if (fileId) throw err; // retry completes the same set of objects before publishing
          logger.warn('Thumbnail upload failed', { error: err.message });
        }
      }
    }

    // Determine file type based on category and mime type
    let fileType = 'portfolio_image';
    if (fileCategory === 'VIDEO') fileType = 'portfolio_video';
    if (fileCategory === 'DOCUMENT') fileType = 'portfolio_document';
    if (file.originalname.toLowerCase().includes('resume') || file.originalname.toLowerCase().includes('cv')) {
      fileType = 'resume';
    }
    if (file.originalname.toLowerCase().includes('cert')) {
      fileType = 'certification';
    }

    const visibility = fileCategory === 'DOCUMENT' ? 'private' : 'public';

    // Upload to S3 (stream videos from disk; pass Buffer for images/documents)
    const uploadPayload = processedBuffer
      ? { body: processedBuffer, contentLength: processedBuffer.length }
      : fileCategory === 'VIDEO'
        ? fileUploadBody(file, req._uploadAbortSignal)
        : { body: await readFileBuffer(file), contentLength: file.size };
    const { url: fileUrl, key: s3Key } = await s3.uploadToS3(
      uploadPayload.body,
      objectKey('portfolio', ext),
      file.mimetype,
      undefined,
      // A document (a resume, a certificate) is kept out of shared caches.
      { contentLength: uploadPayload.contentLength, abortSignal: req._uploadAbortSignal, privateFile: visibility === 'private' },
    );
    uploadedKeys.push(s3Key);

    // Save to database
    const row = {
        ...(fileId ? { id: fileId } : {}),
        user_id: userId,
        filename: path.basename(s3Key),
        original_filename: file.originalname,
        file_path: s3Key,
        file_url: fileUrl,
        file_size: uploadPayload.contentLength,
        mime_type: file.mimetype,
        file_extension: ext,
        file_type: fileType,
        file_context: category || null,
        visibility: visibility,
        display_order: displayOrder || 0,
        metadata: {
          title: title || null,
          description: description || null,
          tags: tags || [],
          width: imageMetadata?.width,
          height: imageMetadata?.height,
          thumbnails: thumbnailUrls,
          ...(fingerprint ? { upload_fingerprint: fingerprint } : {})
        },
        processing_status: 'completed'
      };
    const { data: savedFile, error: dbError } = await (fileId
      ? supabaseAdmin.from('File').upsert(row, { onConflict: 'id', ignoreDuplicates: true })
      : supabaseAdmin.from('File').insert(row))
      .select()
      .maybeSingle();

    if (dbError) {
      // A keyed concurrent request may already reference these same objects. Keep
      // them on an uncertain database result; retry uses these exact names again.
      if (!fileId) await s3.deleteFromS3(s3Key);
      logger.error('Database insert error', { error: dbError.message, userId });
      return res.status(500).json({ error: 'Failed to save file record' });
    }

    const saved = savedFile || (fileId ? await readExisting() : null);
    if (!saved) throw new Error('Portfolio upload returned no file');
    if (fileId && (saved.is_deleted || saved.metadata?.upload_fingerprint !== fingerprint)) {
      // Different payloads use disjoint names; a deleted row has no live objects.
      // A deletion winning during upload must not leave late-arriving bytes behind.
      await Promise.all(uploadedKeys.map((key) => s3.deleteFromS3(key)));
    }
    logger.info('Portfolio file uploaded', { fileId: saved.id, userId, fileType });
    return answer(saved);
    
  } catch (err) {
    logger.error('Portfolio upload error', { error: err.message });
    res.status(500).json({ error: 'Failed to upload portfolio file' });
  }
});

/**
 * GET /api/files/portfolio
 * Get current user's portfolio files
 */
router.get('/portfolio', verifyToken, async (req, res) => {
  try {
    const userId = req.user.id;
    const { category } = req.query;
    
    let query = supabaseAdmin
      .from('File')
      .select('*')
      .eq('user_id', userId)
      .in('file_type', ['portfolio_image', 'portfolio_video', 'portfolio_document', 'resume', 'certification'])
      .eq('is_deleted', false)
      .order('display_order', { ascending: true })
      .order('created_at', { ascending: false });

    if (category) {
      query = query.eq('file_context', category);
    }

    const { data: files, error } = await query;
    
    if (error) {
      logger.error('Error fetching portfolio', { error: error.message, userId });
      return res.status(500).json({ error: 'Failed to fetch portfolio files' });
    }
    
    res.json({ files: files || [] });
    
  } catch (err) {
    logger.error('Portfolio fetch error', { error: err.message });
    res.status(500).json({ error: 'Failed to fetch portfolio' });
  }
});

// GET /api/files/portfolio/:userId answers anonymous callers, so it sends only what a visitor's portfolio grid
// shows: never the stored or original file name (an original name often carries a person's name), the storage
// path, the owner's other record ids or processing details.
const PUBLIC_PORTFOLIO_COLUMNS = 'id, file_url, file_type, mime_type, metadata, display_order, created_at';
const PUBLIC_PORTFOLIO_METADATA = ['title', 'description', 'tags', 'width', 'height', 'thumbnails'];

function toPublicPortfolioFile(file) {
  const metadata = file.metadata && typeof file.metadata === 'object'
    ? Object.fromEntries(PUBLIC_PORTFOLIO_METADATA.filter((key) => file.metadata[key] !== undefined).map((key) => [key, file.metadata[key]]))
    : null;
  return { ...file, metadata };
}

/**
 * GET /api/files/portfolio/:userId
 * Get another user's public portfolio files
 */
router.get('/portfolio/:userId', async (req, res) => {
  try {
    const { userId } = req.params;
    
    const { data: files, error } = await supabaseAdmin
      .from('File')
      .select(PUBLIC_PORTFOLIO_COLUMNS)
      .eq('user_id', userId)
      .in('file_type', ['portfolio_image', 'portfolio_video', 'portfolio_document', 'resume', 'certification'])
      .eq('visibility', 'public')
      .eq('is_deleted', false)
      .order('display_order', { ascending: true })
      .order('created_at', { ascending: false });
    
    if (error) {
      logger.error('Error fetching user portfolio', { error: error.message, userId });
      return res.status(500).json({ error: 'Failed to fetch portfolio' });
    }
    
    // A profile with sources (services/profilePage/pieces.js): never more than the person's pieces show.
    const shown = await require('../services/profilePage/pieces').publicGridFilter(userId, files || []);
    res.json({ files: shown.map(toPublicPortfolioFile) });
    
  } catch (err) {
    logger.error('Portfolio fetch error', { error: err.message });
    res.status(500).json({ error: 'Failed to fetch portfolio' });
  }
});

// ============ HOME FILE ROUTES ============

/**
 * POST /api/files/home/:homeId
 * Upload file to home profile
 */
async function authorizeHomeFileUpload(req, res, next) {
  try {
    const fileUploadAccess = await checkHomePermission(req.params.homeId, req.user.id, 'docs.upload');
    if (fileUploadAccess.readFailed) {
      return res.status(503).json({ error: 'Could not check home access. Try again.' });
    }
    if (!fileUploadAccess.hasAccess) {
      return res.status(403).json({ error: 'You do not have access to this home' });
    }
    req._homeFileAccess = fileUploadAccess;
    return next();
  } catch (err) {
    logger.error('Home file authz error', { error: err.message });
    return res.status(503).json({ error: 'Could not check home access. Try again.' });
  }
}

router.post('/home/:homeId', verifyToken, filesUploadLimiter, authorizeHomeFileUpload, upload.single('file'), validate(uploadHomeFileSchema), validateUploadedFileMime, removeUploadedMediaMetadata, async (req, res) => {
  try {
    if (!req.file) {
      return res.status(400).json({ error: 'No file provided' });
    }
    
    const { homeId } = req.params;
    const { fileType, visibility, title, description, category } = req.body;
    // As for a portfolio file: a home's file never carries a purpose the standalone upload owns.
    if (category && Object.hasOwn(STANDALONE_FILE_PURPOSES, String(category))) {
      return res.status(400).json({ error: "That category can't be used here." });
    }
    const userId = req.user.id;
    const file = req.file;
    
    const fileUploadAccess = req._homeFileAccess;
    const isOwner = fileUploadAccess.isOwner;

    // Only owner can upload to home profile
    if (!isOwner && (fileType === 'home_photo' || visibility === 'public')) {
      return res.status(403).json({ error: 'Only home owner can upload public files' });
    }
    
    const fileCategory = getFileCategory(file.mimetype);
    if (!fileCategory) {
      return res.status(415).json({ error: 'Unsupported file type' });
    }
    
    const sizeValidation = validateFileSize(file.size, fileCategory);
    if (!sizeValidation.valid) {
      return res.status(413).json({ error: sizeValidation.error });
    }
    
    await checkStorageQuota(userId, file.size);
    
    const filename = generateFilename(file.originalname, userId);
    const ext = path.extname(file.originalname).toLowerCase();
    const folderPath = `homes/${homeId}/${visibility}`;
    const filePath = `${folderPath}/${filename}`;
    
    let processedBuffer = null;
    let imageMetadata = null;
    let thumbnailUrls = {};
    
    if (fileCategory === 'IMAGE') {
      const { processed, thumbnails, metadata } = await processImage(await readFileBuffer(file), filename);
      processedBuffer = processed;
      imageMetadata = metadata;
      
      for (const [sizeName, thumbBuffer] of Object.entries(thumbnails)) {
        const thumbFilename = `thumb_${sizeName}_${filename.replace(ext, '.webp')}`;
        const thumbPath = `${folderPath}/thumbnails/${thumbFilename}`;
        
        try {
          const bucketName = visibility === 'public' ? 'public' : 'private';
          await uploadToSupabase(thumbBuffer, thumbPath, bucketName, 'image/webp');
          // A private photo's thumbnails open by a signed link, as the photo does: the private bucket has no public address.
          thumbnailUrls[sizeName] = bucketName === 'private'
            ? await getSignedUrl(bucketName, thumbPath, 3600 * 24 * 7)
            : getPublicUrl(bucketName, thumbPath);
        } catch (err) {
          logger.warn('Thumbnail upload failed', { error: err.message });
        }
      }
    }
    
    const bucketName = visibility === 'public' ? 'public' : 'private';
    await uploadToSupabase(processedBuffer || await readFileBuffer(file), filePath, bucketName, file.mimetype);
    
    let fileUrl;
    if (bucketName === 'private') {
      fileUrl = await getSignedUrl(bucketName, filePath, 3600 * 24 * 7);
    } else {
      fileUrl = getPublicUrl(bucketName, filePath);
    }
    
    const { data: savedFile, error: dbError } = await supabaseAdmin
      .from('File')
      .insert({
        user_id: userId,
        home_id: homeId,
        filename: filename,
        original_filename: file.originalname,
        file_path: filePath,
        file_url: fileUrl,
        file_size: processedBuffer ? processedBuffer.length : file.size,
        mime_type: file.mimetype,
        file_extension: ext,
        file_type: fileType,
        file_context: category || null,
        visibility: visibility,
        metadata: {
          title: title || null,
          description: description || null,
          width: imageMetadata?.width,
          height: imageMetadata?.height,
          thumbnails: thumbnailUrls
        },
        processing_status: 'completed'
      })
      .select()
      .single();
    
    if (dbError) {
      await deleteFromSupabase(bucketName, filePath);
      logger.error('Database insert error', { error: dbError.message, userId });
      return res.status(500).json({ error: 'Failed to save file record' });
    }
    
    // If it's a home photo and it's the first one, set as home profile picture
    if (fileType === 'home_photo' && visibility === 'public') {
      const { data: existingPhotos } = await supabaseAdmin
        .from('File')
        .select('id')
        .eq('home_id', homeId)
        .eq('file_type', 'home_photo')
        .eq('visibility', 'public')
        .limit(1);
      
      if (!existingPhotos || existingPhotos.length === 1) {
        await supabaseAdmin
          .from('Home')
          .update({ 
            profile_picture_url: fileUrl,
            updated_at: new Date().toISOString()
          })
          .eq('id', homeId);
      }
    }
    
    logger.info('Home file uploaded', { fileId: savedFile.id, homeId, fileType });
    
    res.status(201).json({
      message: 'File uploaded to home successfully',
      file: {
        id: savedFile.id,
        url: fileUrl,
        type: fileType,
        visibility: visibility,
        thumbnails: thumbnailUrls
      }
    });
    
  } catch (err) {
    logger.error('Home file upload error', { error: err.message });
    res.status(500).json({ error: 'Failed to upload home file' });
  }
});

// GET /api/files/home/:homeId?visibility=public answers any signed-in account, so it sends only what a public photo or file
// needs: never the uploader's id, the stored or original file name (an original name often carries a person's name), the
// storage path, the category or processing details. The household's private listing keeps its full rows.
const PUBLIC_HOME_FILE_COLUMNS = 'id, file_url, file_type, mime_type, metadata, created_at';
const PUBLIC_HOME_FILE_METADATA = ['title', 'description', 'width', 'height', 'thumbnails'];

function toPublicHomeFile(file) {
  const metadata = file.metadata && typeof file.metadata === 'object'
    ? Object.fromEntries(PUBLIC_HOME_FILE_METADATA.filter((key) => file.metadata[key] !== undefined).map((key) => [key, file.metadata[key]]))
    : null;
  return { ...file, metadata };
}

/**
 * GET /api/files/home/:homeId
 * Get home's files
 */
router.get('/home/:homeId', verifyToken, async (req, res) => {
  try {
    const { homeId } = req.params;
    const userId = req.user.id;
    const { visibility = 'public' } = req.query;
    
    if (visibility !== 'public' && visibility !== 'private') {
      return res.status(400).json({ error: 'Visibility must be public or private' });
    }

    if (visibility === 'private') {
      // The permission helper checks active membership, time windows and IAM
      // overrides. A historical occupancy row is not an access grant. This list knows nothing of who a document is
      // for (members, managers, sensitive), so it needs the right to manage documents, not only to read them.
      const fileViewAccess = await checkHomePermission(homeId, userId, 'docs.manage');
      if (fileViewAccess.readFailed) {
        return res.status(503).json({ error: 'Could not check home access. Try again.' });
      }
      if (!fileViewAccess.hasAccess) {
        return res.status(403).json({ error: 'Access denied' });
      }
    } else {
      // Explicitly public files remain visible to authenticated visitors.
      const { data: home, error: homeError } = await supabaseAdmin
        .from('Home').select('id').eq('id', homeId).maybeSingle();
      if (homeError) {
        return res.status(503).json({ error: 'Could not load home. Try again.' });
      }
      if (!home) return res.status(404).json({ error: 'Home not found' });
    }
    
    const { data: files, error } = await supabaseAdmin
      .from('File')
      .select(visibility === 'public' ? PUBLIC_HOME_FILE_COLUMNS : '*')
      .eq('home_id', homeId)
      .eq('visibility', visibility)
      .eq('is_deleted', false)
      .order('created_at', { ascending: false });
    
    if (error) {
      logger.error('Error fetching home files', { error: error.message, homeId });
      return res.status(500).json({ error: 'Failed to fetch home files' });
    }
    
    // Byte-contract documents have their own current HomeDocument visibility.
    // Only that API may expose their metadata; legacy File visibility is broader.
    const legacyFiles = (files || []).filter(file => !['home_document_v1', 'home_task_media_v1', 'home_claim_evidence_v1', 'home_lease_evidence_v1'].includes(file.metadata?.storage_contract));
    res.json({ files: visibility === 'public' ? legacyFiles.map(toPublicHomeFile) : legacyFiles });
    
  } catch (err) {
    logger.error('Home files fetch error', { error: err.message });
    res.status(500).json({ error: 'Failed to fetch home files' });
  }
});

// ============ GENERAL FILE ROUTES (from original) ============

/**
 * POST /api/files/upload
 * Generic file upload — used for voice postscripts and other standalone uploads.
 * Returns { message, file: { id, url } }
 */
router.post('/upload', verifyToken, filesUploadLimiter, upload.single('file'), validateUploadedFileMime, removeUploadedMediaMetadata, async (req, res) => {
  try {
    if (!req.file) {
      return res.status(400).json({ error: 'No file provided' });
    }

    const userId = req.user.id;
    const file = req.file;
    const { value, error } = standaloneUploadSchema.validate({
      file_type: req.body.file_type, visibility: req.body.visibility,
    });
    if (error) return res.status(400).json({ error: 'Invalid file type or visibility' });
    const purpose = Object.hasOwn(STANDALONE_FILE_PURPOSES, value.file_type) ? value.file_type : null;
    const fileType = purpose ? STANDALONE_FILE_PURPOSES[purpose] : value.file_type;
    const visibility = value.visibility;

    const fileCategory = getFileCategory(file.mimetype);
    if (!fileCategory) {
      return res.status(415).json({ error: 'Unsupported file type' });
    }

    const sizeValidation = validateFileSize(file.size, fileCategory);
    if (!sizeValidation.valid) {
      return res.status(413).json({ error: sizeValidation.error });
    }

    if (purpose === 'gig_completion') {
      const saved = await s3.createPrivateGigCompletionFile(req.body.gig_id, userId, file);
      return res.status(201).json({ message: 'File uploaded successfully', file: { id: saved.id, url: saved.file_url } });
    }

    await checkStorageQuota(userId, file.size);

    const ext = path.extname(file.originalname).toLowerCase();
    const folder = purpose === 'voice_postscript' ? 'voice-postscripts' : purpose === 'dispatch_photo' ? 'dispatch-photos' : 'uploads';

    // Verification documents (licenses, EIN letters, utility bills) go to private storage with no
    // public URL; admins review them through short-lived links.
    const verificationDoc = purpose === 'business_verification';
    // A voice postscript or a parcel's condition photo goes to private storage too, answered with a signed link; the
    // letter or parcel keeps its reference (services/mailPrivateMedia). With no private bucket it is stored as before.
    const mailMedia = mailPrivateMedia.keptPrivately(purpose, file.mimetype)
      ? await mailPrivateMedia.store({ buffer: await readFileBuffer(file), originalname: file.originalname, mimetype: file.mimetype }, purpose)
      : null;
    let fileUrl;
    let s3Key;
    let metadata;
    if (verificationDoc) {
      ({ url: fileUrl, key: s3Key, metadata } = await businessVerificationStorage.store(userId, file));
    } else if (mailMedia) {
      ({ url: fileUrl, key: s3Key, metadata } = mailMedia);
    } else {
      const uploadBody = fileCategory === 'VIDEO'
        ? fileUploadBody(file, req._uploadAbortSignal)
        : { body: await readFileBuffer(file), contentLength: file.size };
      ({ url: fileUrl, key: s3Key } = await s3.uploadToS3(
        uploadBody.body,
        // A voice postscript goes into a letter, which may go out as a business: its key names no uploader.
        purpose === 'voice_postscript' || purpose === 'dispatch_photo'
          ? s3.generateOpaqueS3Key(folder, file.originalname)
          : s3.generateS3Key(folder, file.originalname, userId),
        file.mimetype,
        undefined,
        { contentLength: uploadBody.contentLength, abortSignal: req._uploadAbortSignal,
          privateFile: visibility === 'private' && !SHOWN_TO_OTHERS.has(value.file_type) },
      ));
    }

    const { data: savedFile, error: dbError } = await supabaseAdmin
      .from('File')
      .insert({
        ...(mailMedia ? { id: mailMedia.id } : {}),
        user_id: userId,
        filename: path.basename(s3Key),
        original_filename: file.originalname,
        file_path: s3Key,
        // A private file's row keeps its reference, never a link that expires.
        file_url: mailMedia ? mailMedia.reference : fileUrl,
        file_size: file.size,
        mime_type: file.mimetype,
        file_extension: ext,
        file_type: fileType,
        ...(purpose ? { file_context: purpose } : {}),
        ...(metadata ? { metadata } : {}),
        visibility: verificationDoc || mailMedia ? 'private' : visibility,
        processing_status: 'completed',
      })
      .select()
      .single();

    if (dbError) {
      if (verificationDoc) await businessVerificationStorage.remove(metadata.storage_bucket, s3Key);
      else if (mailMedia) await mailPrivateMedia.remove(metadata.storage_bucket, s3Key);
      else await s3.deleteFromS3(s3Key);
      logger.error('Database insert error (upload)', { error: dbError.message, userId });
      return res.status(500).json({ error: 'Failed to save file record' });
    }

    logger.info('File uploaded', { fileId: savedFile.id, userId, fileType });

    res.status(201).json({
      message: 'File uploaded successfully',
      file: { id: savedFile.id, url: fileUrl },
    });
  } catch (err) {
    logger.warn('File upload unavailable', { status: err.statusCode || 500 });
    res.status(err.statusCode || 500).json({ error: 'Failed to upload file. Please retry.' });
  }
});

/**
 * DELETE /api/files/:id
 * Delete a file
 */
router.delete('/:id', verifyToken, async (req, res) => {
  try {
    const { id } = req.params;
    const userId = req.user.id;
    
    // soft_delete_file checks the file belongs to p_user_id itself. It runs as its caller, so the
    // anon client (no user identity under row-level security) never found the row and every delete
    // answered 404; the service client lets the function's own owner check decide.
    const { data, error } = await supabaseAdmin.rpc('soft_delete_file', {
      p_file_id: id,
      p_user_id: userId
    });
    
    if (error || !data.success) {
      return res.status(data?.error === 'Not authorized' ? 403 : 404).json({ 
        error: data?.error || 'Failed to delete file' 
      });
    }
    
    logger.info('File deleted', { fileId: id, userId });
    
    res.json({ message: 'File deleted successfully' });
    
  } catch (err) {
    logger.error('File delete error', { error: err.message, fileId: req.params.id });
    res.status(500).json({ error: 'Failed to delete file' });
  }
});

/**
 * GET /api/files/quota
 * Get user's storage quota
 */
router.get('/quota', verifyToken, async (req, res) => {
  try {
    const userId = req.user.id;
    
    const { data, error } = await supabaseAdmin.rpc('get_or_create_user_quota', {
      p_user_id: userId
    });
    
    if (error) {
      logger.error('Error fetching quota', { error: error.message, userId });
      return res.status(500).json({ error: 'Failed to fetch quota' });
    }
    
    res.json({ quota: data[0] || {} });
    
  } catch (err) {
    logger.error('Quota fetch error', { error: err.message });
    res.status(500).json({ error: 'Failed to fetch quota' });
  }
});

module.exports = router;
