'use strict';

/**
 * The text of a menu or price list PDF, read in memory and dropped once read (the same way services/householdDocuments
 * reads a household's report): a worker thread under a memory cap and a time limit, nothing on disk, nothing logged.
 * `menuLines` then reads the plain case without AI: one item and its price on a line, under section headings.
 */

const path = require('node:path');
const { Worker } = require('node:worker_threads');
const { parsePrice, nameKey } = require('./normalize');

const MAX_PAGES = 12;
const TIME_LIMIT_MS = 12_000;
const MEMORY_MB = 256;
const MAX_READERS = 2;
// Fewer letters than this per page and the file is a scan: there is no text to read.
const LETTERS_PER_PAGE = 40;
let running = 0;
const waiting = [];

const failure = (code) => Object.assign(new Error(code), { code });
const isPdf = (bytes) => Buffer.isBuffer(bytes) && bytes.length > 5 && bytes.subarray(0, 1024).includes('%PDF-');

/** Waits for a reader, or throws the signal's reason when the import ends first (it never takes a reader then). */
async function turn(signal, fn) {
  signal?.throwIfAborted();
  if (running >= MAX_READERS) {
    await new Promise((resolve, reject) => {
      const place = { start() { signal?.removeEventListener('abort', leave); resolve(); } };
      function leave() {
        waiting.splice(waiting.indexOf(place), 1);
        reject(signal.reason);
      }
      signal?.addEventListener('abort', leave, { once: true });
      waiting.push(place);
    });
  } else running += 1;
  // A reader given back goes straight to the next in line, so `running` never counts past the most there may be.
  try { return await fn(); } finally {
    const next = waiting.shift();
    if (next) next.start(); else running -= 1;
  }
}

function runWorker(bytes, signal) {
  signal?.throwIfAborted();
  const copy = new Uint8Array(bytes);
  return new Promise((resolve, reject) => {
    const worker = new Worker(path.join(__dirname, 'pdfTextWorker.mjs'), {
      workerData: { bytes: copy, maxPages: MAX_PAGES },
      transferList: [copy.buffer],
      resourceLimits: { maxOldGenerationSizeMb: MEMORY_MB, maxYoungGenerationSizeMb: 48 },
      stdout: true,
      stderr: true,
    });
    worker.stdout.resume();
    worker.stderr.resume();
    let settled = false;
    const finish = (error, result) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      signal?.removeEventListener('abort', stop);
      worker.terminate().catch(() => {});
      if (error) reject(error);
      else resolve(result);
    };
    const stop = () => finish(signal.reason);
    const timer = setTimeout(() => finish(failure('PDF_UNREADABLE')), TIME_LIMIT_MS);
    signal?.addEventListener('abort', stop, { once: true });
    worker.once('message', (result) => (result?.error ? finish(failure(result.error)) : finish(null, result.pages)));
    worker.once('error', () => finish(failure('PDF_UNREADABLE')));
    worker.once('exit', () => finish(failure('PDF_UNREADABLE')));
  });
}

/**
 * @param {Buffer} bytes
 * @param {{ signal?: AbortSignal }} [options]  the import's deadline: past it, no reader is started and a running one stops
 * @returns {Promise<{ pages: string[][], scanned: boolean }>}  `scanned`: pictures of pages, with no text to read.
 * @throws {Error} code NOT_PDF, PDF_LOCKED, PDF_UNREADABLE or PDF_TOO_LONG; the signal's reason when it ended first
 */
async function readPdf(bytes, { signal = null } = {}) {
  if (!isPdf(bytes)) throw failure('NOT_PDF');
  const pages = await turn(signal, () => runWorker(bytes, signal));
  const letters = pages.flat().reduce((sum, line) => sum + (line.match(/\p{L}/gu) || []).length, 0);
  return { pages, scanned: letters < LETTERS_PER_PAGE * pages.length };
}

// ── A plain menu, without AI ─────────────────────────────────

const PRICE = '(?:from\\s+|starting at\\s+)?\\$?\\s?\\d{1,4}(?:,\\d{3})?(?:\\.\\d{2})?(?:\\s?(?:-|–|—|to)\\s?\\$?\\d{1,4}(?:\\.\\d{2})?)?(?:\\s?(?:\\/|per)\\s?[a-z. ]{1,12})?(?:\\s?\\+|\\s+and up)?';
// "Sourdough loaf ....... $9.00": words, a gap (dots, a tab, spaces, a dash), the price, nothing after it.
const PRICED = new RegExp(`^(.{2,120}?)(?:\\s*[.·•_…]{2,}\\s*|\\t|\\s+[-–—:|]\\s+|\\s+(?=\\$))(${PRICE})$`, 'i');
const ANY_PRICE = /\$\s?\d|(?:^|\s)\d{1,3}\.\d{2}(?!\d)/g;
const HEADING = /^[\p{L}][\p{L}\p{N} &'’/,+-]{1,48}$/u;

/**
 * The items of a menu whose lines are "name … price", or null when the page isn't that plain (two columns, sizes in a
 * table, prices in running text): then nothing is guessed and the AI reading, or the owner, does it.
 * @returns {object[]|null}  raw lines for normalize.buildJob
 */
function menuLines(pages) {
  const lines = [];
  // A menu that writes its headings in capitals doesn't have them in "Title Case" too: there, that is a description.
  const capitals = pages.flat().filter((line) => HEADING.test(line) && line === line.toUpperCase()).length >= 2;
  let category = null;
  let last = null;
  let printed = 0;
  for (const raw of pages.flat()) {
    const line = raw.trim();
    printed += (line.match(ANY_PRICE) || []).length;
    const priced = PRICED.exec(line);
    if (priced && !/\t/.test(priced[1]) && (priced[1].match(ANY_PRICE) || []).length === 0 && /\p{L}{2}/u.test(priced[1])) {
      const price = parsePrice(priced[2]);
      // A bare number is a price only with its cents or a dollar sign ("Page 12", "Suite 200").
      if ((price.price_cents !== null || price.from) && /[$.]|from/i.test(priced[2])) {
        last = { name: priced[1].replace(/[\s.·•_…:–—-]+$/u, ''), category, description: null, ...price, kind: null };
        lines.push(last);
        continue;
      }
    }
    if (/\t/.test(line) || ANY_PRICE.test(line)) { ANY_PRICE.lastIndex = 0; last = null; continue; }
    ANY_PRICE.lastIndex = 0;
    const words = line.split(' ').length;
    const capital = line === line.toUpperCase();
    // Right under an item a short line is its description unless it is written as a heading is; anywhere else it heads what follows.
    const titled = !capitals && line.split(' ').every((word) => /^[\p{Lu}\p{N}&]/u.test(word) || /^(and|of|the|with|for|from|to|in|on)$/.test(word));
    const isHeading = HEADING.test(line) && words <= 5 && (capital || titled || last === null);
    if (isHeading) { category = capital ? line.toLowerCase().replace(/(^|[\s/&-])\p{L}/gu, (m) => m.toUpperCase()) : line; last = null; } else if (last && words >= 2) {
      last.description = `${last.description ? `${last.description} ` : ''}${line}`.slice(0, 600);
    }
  }
  // Only a page whose printed prices were nearly all read this way counts as plain.
  return lines.length >= 3 && lines.length >= printed * 0.85 && new Set(lines.map((l) => nameKey(l.name))).size >= lines.length * 0.9 ? lines : null;
}

module.exports = { readPdf, menuLines, isPdf, MAX_PAGES };
