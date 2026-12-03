'use strict';

/**
 * Whole files, fetched to this server's disk and kept untouched in S3 before anything is built from them
 * (07-data-design §4: "the fetch writes the untouched copy to S3 first"). Nothing is held in memory: the body streams
 * to a file while its SHA-256 is taken. A body shorter than the Content-Length the server announced is refused as cut
 * short.
 *
 * The raw copy goes to s3://$BUSINESS_CATALOG_BUCKET/raw/<source>/<YYYY-MM-DD>/<file>. With no bucket set it is skipped
 * (logged once); a failed upload is logged and the load goes on, since the file on disk is complete.
 */

const fs = require('node:fs');
const fsp = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const { Readable, Transform } = require('node:stream');
const { pipeline } = require('node:stream/promises');
const logger = require('../../utils/logger');

const USER_AGENT = 'PantopusBot/1.0 (public records loader)';
const ATTEMPTS = 3;

class IncompleteDownloadError extends Error {}

const wait = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); });

/** A fresh folder for one load's files, under the system's temporary folder. */
async function workFolder(source) {
  return fsp.mkdtemp(path.join(os.tmpdir(), `pantopus-public-records-${source}-`));
}

/**
 * Fetches `url` to `dest`. Answers { bytes, sha256, expected_bytes }. Retries twice on a failed connection or a 5xx;
 * a 4xx stops at once (a moved or retired URL needs a person).
 */
async function downloadToFile(url, dest, { label = 'file', timeoutMs = 20 * 60 * 1000 } = {}) {
  let lastError = null;
  for (let attempt = 1; attempt <= ATTEMPTS; attempt += 1) {
    try {
      const response = await fetch(url, {
        headers: { 'User-Agent': USER_AGENT, Accept: 'text/csv, application/zip, */*' },
        signal: AbortSignal.timeout(timeoutMs),
        redirect: 'follow',
      });
      if (!response.ok || !response.body) {
        const error = new Error(`${label} answered ${response.status}`);
        error.status = response.status;
        throw error;
      }
      const expected = Number(response.headers.get('content-length')) || null;
      const hash = crypto.createHash('sha256');
      let bytes = 0;
      const counter = new Transform({
        transform(chunk, _encoding, callback) {
          bytes += chunk.length;
          hash.update(chunk);
          callback(null, chunk);
        },
      });
      await pipeline(Readable.fromWeb(response.body), counter, fs.createWriteStream(dest));
      if (expected && bytes !== expected) {
        throw new IncompleteDownloadError(`${label} came back with ${bytes} of ${expected} bytes`);
      }
      return { bytes, sha256: hash.digest('hex'), expected_bytes: expected };
    } catch (error) {
      lastError = error;
      if (error.status && error.status < 500) break;
      if (attempt < ATTEMPTS) await wait(attempt * 15 * 1000);
    }
  }
  throw lastError;
}

/** SHA-256 and size of a file already on disk (an operator's download, read by the CLI). */
async function describeFile(file) {
  const hash = crypto.createHash('sha256');
  let bytes = 0;
  for await (const chunk of fs.createReadStream(file)) {
    bytes += chunk.length;
    hash.update(chunk);
  }
  return { bytes, sha256: hash.digest('hex'), expected_bytes: null };
}

let bucketWarned = false;

/** The bucket raw copies go to, or null (logged once). */
function rawBucket() {
  const bucket = String(process.env.BUSINESS_CATALOG_BUCKET || '').trim();
  if (!bucket && !bucketWarned) {
    bucketWarned = true;
    logger.info('publicRecords: BUSINESS_CATALOG_BUCKET is not set; raw copies are not kept');
  }
  return bucket || null;
}

/**
 * Puts the untouched file at raw/<source>/<day>/<name>. Answers the key, or null when there is no bucket or the
 * upload failed (logged).
 */
async function keepRawCopy({ source, day, name, file, sha256 }) {
  const bucket = rawBucket();
  if (!bucket) return null;
  const key = `raw/${source}/${day}/${name}`;
  try {
    const { PutObjectCommand } = require('@aws-sdk/client-s3');
    const { s3Client } = require('../../config/aws');
    const { size } = await fsp.stat(file);
    await s3Client.send(new PutObjectCommand({
      Bucket: bucket,
      Key: key,
      Body: fs.createReadStream(file),
      ContentLength: size,
      ServerSideEncryption: 'AES256',
      Metadata: { sha256: sha256 || '' },
    }));
    return key;
  } catch (error) {
    logger.warn('publicRecords: raw copy not kept', { source, key, error: error.message });
    return null;
  }
}

/** Writes a small JSON note beside the raw copies (a quarantined read's counts), when there is a bucket. */
async function keepNote({ source, day, name, body }) {
  const bucket = rawBucket();
  if (!bucket) return null;
  const key = `quarantine/${source}/${day}/${name}`;
  try {
    const { PutObjectCommand } = require('@aws-sdk/client-s3');
    const { s3Client } = require('../../config/aws');
    await s3Client.send(new PutObjectCommand({
      Bucket: bucket,
      Key: key,
      Body: JSON.stringify(body, null, 2),
      ContentType: 'application/json',
      ServerSideEncryption: 'AES256',
    }));
    return key;
  } catch (error) {
    logger.warn('publicRecords: quarantine note not kept', { source, key, error: error.message });
    return null;
  }
}

module.exports = {
  USER_AGENT,
  IncompleteDownloadError,
  workFolder,
  downloadToFile,
  describeFile,
  keepRawCopy,
  keepNote,
};
