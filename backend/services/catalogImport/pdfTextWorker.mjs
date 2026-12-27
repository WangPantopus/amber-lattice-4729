/**
 * A menu's or price list's PDF as lines of text, for pdfText.js. It runs in its own worker thread, under the caller's
 * memory cap and time limit, and only reads: no page is drawn, no script or font runs.
 *
 * In: workerData { bytes: Uint8Array, maxPages }. Out: one message, { pages: string[][] } (each page's lines, a wide gap
 * kept as a tab) or { error: 'PDF_LOCKED' | 'PDF_UNREADABLE' | 'PDF_TOO_LONG' }. Nothing here logs.
 */
import { parentPort, workerData } from 'node:worker_threads';
import { createRequire } from 'node:module';
import path from 'node:path';

const require = createRequire(import.meta.url);
const root = path.dirname(require.resolve('pdfjs-dist/package.json'));
// Pieces of one line sit within this share of their height of each other, top to bottom.
const SAME_LINE = 0.5;
const MAX_LINES_A_PAGE = 600;

/** A page's pieces as lines, top to bottom. A gap wider than two letters is a tab: a price column, a second column. */
function linesOf(items) {
  const pieces = items.filter((item) => typeof item.str === 'string' && item.str.trim())
    .map((item) => ({ text: item.str.replace(/\s+/g, ' '), x: item.transform[4], y: item.transform[5], width: item.width || 0, height: Math.abs(item.transform[3]) || item.height || 10 }));
  pieces.sort((a, b) => b.y - a.y || a.x - b.x);
  const lines = [];
  for (const piece of pieces) {
    const line = lines[lines.length - 1];
    if (line && line.y - piece.y <= Math.max(2, Math.min(line.height, piece.height) * SAME_LINE)) line.pieces.push(piece);
    else lines.push({ y: piece.y, height: piece.height, pieces: [piece] });
  }
  return lines.slice(0, MAX_LINES_A_PAGE).map((line) => {
    let text = '';
    let end = null;
    for (const piece of line.pieces.sort((a, b) => a.x - b.x)) {
      const gap = end === null ? 0 : piece.x - end;
      text += gap > piece.height * 1.5 ? '\t' : gap > piece.height * 0.15 ? ' ' : '';
      text += piece.text;
      end = piece.x + piece.width;
    }
    return text.replace(/ *\t[ \t]*/g, '\t').replace(/ {2,}/g, ' ').trim();
  }).filter(Boolean);
}

async function read() {
  const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
  // The worker's code runs here, in this thread, instead of a second one.
  globalThis.pdfjsWorker = await import('pdfjs-dist/legacy/build/pdf.worker.mjs');
  let task;
  let doc;
  try {
    task = pdfjs.getDocument({
      data: workerData.bytes,
      isEvalSupported: false,
      disableFontFace: true,
      useSystemFonts: false,
      disableAutoFetch: true,
      isOffscreenCanvasSupported: false,
      isImageDecoderSupported: false,
      enableXfa: false,
      verbosity: 0,
      cMapUrl: `${path.join(root, 'cmaps')}/`,
      cMapPacked: true,
      standardFontDataUrl: `${path.join(root, 'standard_fonts')}/`,
    });
    doc = await task.promise;
  } catch (error) {
    task?.destroy().catch(() => {});
    return { error: error?.name === 'PasswordException' ? 'PDF_LOCKED' : 'PDF_UNREADABLE' };
  }
  try {
    if (doc.numPages > workerData.maxPages) return { error: 'PDF_TOO_LONG' };
    const pages = [];
    for (let number = 1; number <= doc.numPages; number += 1) {
      const page = await doc.getPage(number);
      const content = await page.getTextContent();
      pages.push(linesOf(content.items));
      page.cleanup();
    }
    return { pages };
  } catch {
    return { error: 'PDF_UNREADABLE' };
  } finally {
    await task.destroy();
  }
}

read().then((result) => parentPort.postMessage(result), () => parentPort.postMessage({ error: 'PDF_UNREADABLE' }));
