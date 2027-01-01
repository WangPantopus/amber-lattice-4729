'use strict';

/**
 * Lane 2, photos of a menu or price board, or a PDF: Claude reads each photo (side by side, so six take as long as
 * one). The files live in memory for this read only: a photo is turned upright, scaled to 1600 px and written as a JPEG
 * without its metadata (place, camera, time), also in memory. Nothing is stored, logged or sent anywhere else.
 */

const sharp = require('sharp');
const { removePhotoMetadata } = require('../photoMetadata');
const { pdfBlock } = require('../ai/photos');
const { fence, readParts } = require('./aiReading');
const { readPdf, menuLines, isPdf } = require('./pdfText');
const { cutText } = require('./websiteAiExtractor');
const { failure, invalid } = require('./errors');

const MAX_PHOTOS = 6;
const MAX_PHOTO_BYTES = 8 * 1024 * 1024;
const MAX_PDF_BYTES = 10 * 1024 * 1024;
const MAX_EDGE = 1600;
const MAX_PIXELS = 100 * 1000 * 1000;
// Claude reads a short PDF whole, layout and all; a longer one goes as its text, in parts, to be done in time.
const WHOLE_PDF_PAGES = 4;

/** What was uploaded, by its bytes: 'photos' or 'pdf'. Throws the VALIDATION error for a mix or the wrong kind. */
async function kindOfUpload(files) {
  if (!files.length) throw invalid('files', 'Choose up to 6 photos, or one PDF.', { details: { max_files: MAX_PHOTOS } });
  const pdfs = files.filter((file) => isPdf(file.buffer));
  if (pdfs.length) {
    if (files.length > 1) throw invalid('files', 'Send photos or one PDF, not both.', { details: { max_files: MAX_PHOTOS } });
    return 'pdf';
  }
  for (const file of files) {
    let format = null;
    try { ({ format } = await sharp(file.buffer, { limitInputPixels: MAX_PIXELS }).metadata()); } catch { /* not a picture */ }
    if (!['jpeg', 'png', 'webp', 'heif'].includes(format)) throw invalid('files', "We can't read that kind of file. Use JPEG, PNG, WebP or HEIC photos, or one PDF.");
    if (file.buffer.length > MAX_PHOTO_BYTES) throw invalid('files', 'Each photo can be up to 8 MB.', { status: 413, details: { max_bytes: MAX_PHOTO_BYTES } });
  }
  return 'photos';
}

async function photoBlock(buffer) {
  try {
    const { format } = await sharp(buffer).metadata();
    const readable = format === 'heif' ? (await removePhotoMetadata(buffer)).buffer : buffer;
    const jpeg = await sharp(readable, { limitInputPixels: MAX_PIXELS }).rotate()
      .resize({ width: MAX_EDGE, height: MAX_EDGE, fit: 'inside', withoutEnlargement: true }).flatten({ background: '#ffffff' })
      .jpeg({ quality: 85 }).toBuffer();
    return { type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data: jpeg.toString('base64') } };
  } catch { return null; }
}

const text = (words) => ({ type: 'text', text: words });

/**
 * `uploads` is emptied as it goes: once a photo or PDF is written out for the request, the bytes that were sent are let
 * go, rather than held beside it for as long as the reading takes.
 * @returns the AI reading of the photos (readParts). Throws FILE_UNREADABLE when no photo could be opened.
 */
async function readPhotos(uploads, { userId, signal }) {
  const sent = uploads.length;
  const blocks = [];
  while (uploads.length) {
    const block = await photoBlock(uploads.shift());
    if (block) blocks.push(block);
  }
  if (!blocks.length) throw failure('FILE_UNREADABLE', { lane: 'photo_vision', message: "We couldn't open those photos. Take them again, or try another way." });
  const opened = blocks.length;
  const read = await readParts(blocks.map((block) => ({ content: [block, text('Read this photo of a menu or price list.')] })), { userId, signal });
  return { ...read, partial: read.partial || opened < sent };
}

/** The PDF's text, kept for both readings: the AI's, and the plain one that still works past the AI limit. */
async function openPdf(bytes, { signal }) {
  const read = await readPdf(bytes, { signal });
  return { ...read, plain: read.scanned ? null : menuLines(read.pages) };
}

/** @returns the AI reading of a PDF (readParts). Empties `uploads`, as readPhotos does. */
function readPdfWithAi(uploads, opened, { userId, signal }) {
  const bytes = uploads.shift();
  if (opened.scanned || opened.pages.length <= WHOLE_PDF_PAGES) {
    const source = opened.scanned ? null : opened.pages.flat().join('\n');
    return readParts([{ content: [pdfBlock(bytes), text('Read this menu or price list.')], source }], { userId, signal });
  }
  const parts = cutText(opened.pages.map((lines) => lines.join('\n')).join('\n')).slice(0, 8);
  return readParts(parts.map((part) => ({
    content: [text(`<website_pages>\n<page path="/menu.pdf">\n${fence(part)}\n</page>\n</website_pages>`)], source: part,
  })), { userId, signal });
}

module.exports = { kindOfUpload, readPhotos, openPdf, readPdfWithAi, MAX_PHOTOS, MAX_PHOTO_BYTES, MAX_PDF_BYTES };
