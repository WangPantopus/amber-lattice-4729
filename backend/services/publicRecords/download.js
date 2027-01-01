'use strict';

/**
 * Whole files, fetched to this server's disk and kept untouched in S3 before anything is built from them
 * (07-data-design §4: "the fetch writes the untouched copy to S3 first"). Nothing is held in memory: the body streams
 * to a file while its SHA-256 is taken. An unencoded body shorter than the Content-Length the server announced is refused
 * as cut short (a gzip-encoded body's length counts the compressed bytes, so it can't be compared).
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
const getLogger = () => {
  try { return require('../../utils/logger'); } catch { return { info: () => {}, warn: () => {} }; }
};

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
      // fetch decodes a gzip/br body as it streams, while Content-Length counts the encoded bytes (irs.gov gzips its
      // region files: 15 MB on the wire, 49 MB of CSV), so the length can only be checked on an unencoded body.
      const encoding = String(response.headers.get('content-encoding') || '').trim().toLowerCase();
      const expected = !encoding || encoding === 'identity' ? Number(response.headers.get('content-length')) || null : null;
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

/**
 * A Socrata dataset's rows matching `where`, only the `select` columns, fetched a page at a time through its query API
 * (`/resource/<id>.csv`) into one CSV file at `dest` (one header). For a national file kept for a few states, so a
 * two-state scope never downloads the country. Answers { bytes, sha256, rows }.
 */
async function socrataQueryToFile({ endpoint, select, where, dest, label = 'dataset', pageSize = 50000 }) {
  const hash = crypto.createHash('sha256');
  const out = fs.createWriteStream(dest);
  let bytes = 0;
  let rows = 0;
  const write = (text) => new Promise((resolve, reject) => {
    bytes += Buffer.byteLength(text);
    hash.update(text);
    out.write(text, (error) => (error ? reject(error) : resolve()));
  });
  try {
    for (let offset = 0; ; offset += pageSize) {
      const query = new URLSearchParams({ $select: select.join(','), $order: ':id', $limit: String(pageSize), $offset: String(offset) });
      if (where) query.set('$where', where);
      let text = null;
      for (let attempt = 1; attempt <= ATTEMPTS && text === null; attempt += 1) {
        try {
          const response = await fetch(`${endpoint}?${query}`, { headers: { 'User-Agent': USER_AGENT }, signal: AbortSignal.timeout(5 * 60 * 1000) });
          if (!response.ok) {
            const error = new Error(`${label} answered ${response.status} at row ${offset}`);
            error.status = response.status;
            throw error;
          }
          text = await response.text();
        } catch (error) {
          if ((error.status && error.status < 500) || attempt === ATTEMPTS) throw error;
          await wait(attempt * 15 * 1000);
        }
      }
      const lines = text.endsWith('\n') ? text : `${text}\n`;
      const firstBreak = lines.indexOf('\n');
      const body = lines.slice(firstBreak + 1);
      // Rows on this page: a quoted field may hold a line break, so count records by the CSV reader's rule cheaply:
      // the page size is what Socrata sent unless it is the last page.
      const pageRows = body ? body.split(/\n(?=")/).filter((line) => line.trim()).length : 0;
      await write(offset === 0 ? lines : body);
      rows += pageRows;
      if (pageRows < pageSize) break;
    }
  } finally {
    await new Promise((resolve) => out.end(resolve));
  }
  return { bytes, sha256: hash.digest('hex'), expected_bytes: null, rows };
}

/**
 * An ArcGIS FeatureServer / MapServer layer's rows matching `where`, only the `outFields` columns, fetched a page at a
 * time in `oidField` order into one NDJSON file at `dest`. Retries transient errors; rejects HTTP 200 JSON `{ error }`.
 * `points: true` adds each feature's point as point_lat and point_lng.
 */
async function arcgisQueryToFile({
  url,
  where = '1=1',
  outFields = '*',
  oidField = 'OBJECTID',
  pageSize = 2000,
  maxPages = 300,
  points = false,
  dest,
  label = 'ArcGIS layer',
}) {
  const out = fs.createWriteStream(dest, { highWaterMark: 1 << 20 });
  let lastOid = -1;
  let rows = 0;
  try {
    for (let page = 0; page < maxPages; page += 1) {
      const pageWhere = `(${where}) AND ${oidField} > ${lastOid}`;
      const params = new URLSearchParams({
        where: pageWhere,
        outFields,
        orderByFields: `${oidField} ASC`,
        resultRecordCount: String(pageSize),
        ...(points ? { returnGeometry: 'true', outSR: '4326' } : { returnGeometry: 'false' }),
        f: 'json',
      });
      let json = null;
      for (let attempt = 1; attempt <= ATTEMPTS; attempt += 1) {
        try {
          const response = await fetch(`${url}?${params.toString()}`, {
            headers: { 'User-Agent': 'PantopusCatalog/1.0' },
            signal: AbortSignal.timeout(45000),
          });
          if (!response.ok) {
            const error = new Error(`${label} answered HTTP ${response.status} at ${oidField}>${lastOid}`);
            error.status = response.status;
            throw error;
          }
          json = await response.json();
          if (json.error) {
            throw new Error(`${label} ArcGIS error: ${json.error.message || JSON.stringify(json.error)}`);
          }
          break;
        } catch (error) {
          if ((error.status && error.status < 500) || attempt === ATTEMPTS) throw error;
          await wait(attempt * 2000);
        }
      }
      const features = Array.isArray(json?.features) ? json.features : [];
      if (!features.length) break;
      const prevOid = lastOid;
      for (const feat of features) {
        const attrs = feat.attributes || {};
        if (points && feat.geometry) Object.assign(attrs, { point_lat: feat.geometry.y, point_lng: feat.geometry.x });
        const oid = Number(attrs[oidField]);
        if (Number.isFinite(oid) && oid > lastOid) lastOid = oid;
        if (!out.write(`${JSON.stringify(attrs)}\n`)) {
          await new Promise((resolve) => out.once('drain', resolve));
        }
        rows += 1;
      }
      if (lastOid === prevOid) break;
      if (features.length < pageSize && !json.exceededTransferLimit) break;
    }
  } finally {
    await new Promise((resolve, reject) => out.end((err) => (err ? reject(err) : resolve())));
  }
  return { rows };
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
    getLogger().info('publicRecords: BUSINESS_CATALOG_BUCKET is not set; raw copies are not kept');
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
    getLogger().warn('publicRecords: raw copy not kept', { source, key, error: error.message });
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
    getLogger().warn('publicRecords: quarantine note not kept', { source, key, error: error.message });
    return null;
  }
}

module.exports = {
  USER_AGENT,
  IncompleteDownloadError,
  workFolder,
  downloadToFile,
  socrataQueryToFile,
  arcgisQueryToFile,
  describeFile,
  keepRawCopy,
  keepNote,
};
