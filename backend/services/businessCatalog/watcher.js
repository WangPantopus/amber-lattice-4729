'use strict';

/**
 * Keeps this server's copy of the business catalog's search file current (plan 3.C). At startup and hourly it reads
 * search/current.json from the catalog's bucket; when that names a release this server doesn't have, it checks the
 * free disk, downloads the compressed file and decompresses it as it arrives, beside the live file, checks the
 * download's SHA-256 and the file's size, opens it, and swaps every query over to it without a restart. The file it
 * replaced is deleted a day later. Any failure keeps the file this server has. Nothing else in the API waits on this.
 *
 *   BUSINESS_CATALOG_PATH    A search file on this machine (a laptop, a local stack). The bucket is not read.
 *   BUSINESS_CATALOG_BUCKET  The private bucket (name, in us-west-2), or file:///dir for a folder laid out the same
 *                            way (a local stand-in for S3). Unset, with no PATH either: the catalog answers unavailable.
 *   BUSINESS_CATALOG_DIR     Where the files live (default /var/lib/pantopus/business-catalog, the host's own volume).
 *   BUSINESS_CATALOG_REGION  Default us-west-2.
 *   BUSINESS_CATALOG_AWS_ACCESS_KEY_ID, BUSINESS_CATALOG_AWS_SECRET_ACCESS_KEY  A read-only key for search/*; unset,
 *                            the AWS SDK's own chain (the host's role).
 *
 * Two API containers share the directory during a release, and staging and production share one host: every file is
 * written under a name of this process's own and renamed into place, so none ever reads another's half-written file.
 * A release's file is named by its release and SHA-256, so a second server following the same release opens the
 * file the first downloaded. Each environment keeps its own state file, and a retired file is deleted only when no
 * environment's state still names it.
 */

const fs = require('node:fs');
const fsp = require('node:fs/promises');
const path = require('node:path');
const zlib = require('node:zlib');
const crypto = require('node:crypto');
const { pipeline } = require('node:stream/promises');
const { Readable, Transform } = require('node:stream');
const { fileURLToPath } = require('node:url');
const logger = require('../../utils/logger');
const metrics = require('../../utils/metrics');
const tracing = require('../../utils/tracing');
const catalog = require('./index');

const HOUR_MS = 60 * 60 * 1000;
const KEEP_OLD_MS = 24 * HOUR_MS;
const DOWNLOAD_TIMEOUT_MS = 60 * 60 * 1000;
// Room to leave on the disk beyond the two new files.
const DISK_MARGIN_BYTES = 512 * 1024 * 1024;
// SQLite's own words for a file that isn't whole: SQLITE_CORRUPT, SQLITE_NOTADB.
const DAMAGED = new Set([11, 26]);
const stateFile = () => `state-${(env('APP_ENV') || 'local').replace(/[^\w-]/g, '')}.json`;

const env = (key) => (process.env[key] || '').trim();
const dirOf = () => env('BUSINESS_CATALOG_DIR') || '/var/lib/pantopus/business-catalog';

let timer = null;
let checking = null;

// ---------------------------------------------------------------- where the releases come from

function s3Store(bucket) {
  const { S3Client, GetObjectCommand } = require('@aws-sdk/client-s3');
  const keyId = env('BUSINESS_CATALOG_AWS_ACCESS_KEY_ID');
  const secret = env('BUSINESS_CATALOG_AWS_SECRET_ACCESS_KEY');
  const client = new S3Client({
    region: env('BUSINESS_CATALOG_REGION') || 'us-west-2',
    ...(keyId && secret ? { credentials: { accessKeyId: keyId, secretAccessKey: secret } } : {}),
  });
  return {
    describe: 's3',
    async read(key, { timeoutMs = 30000 } = {}) {
      const response = await client.send(new GetObjectCommand({ Bucket: bucket, Key: key }),
        { abortSignal: AbortSignal.timeout(timeoutMs) });
      return response.Body; // a Node readable stream
    },
  };
}

function folderStore(root) {
  return {
    describe: 'folder',
    async read(key) {
      const file = path.join(root, ...key.split('/'));
      await fsp.access(file);
      return fs.createReadStream(file);
    },
  };
}

function storeFromEnv() {
  const bucket = env('BUSINESS_CATALOG_BUCKET');
  if (!bucket) return null;
  if (bucket.startsWith('file://')) return folderStore(fileURLToPath(bucket));
  return s3Store(bucket.replace(/^s3:\/\//, '').replace(/\/+$/, ''));
}

async function readJson(store, key) {
  const body = await store.read(key);
  const chunks = [];
  for await (const chunk of body) chunks.push(chunk);
  return JSON.parse(Buffer.concat(chunks).toString('utf8'));
}

// ---------------------------------------------------------------- this server's files

async function readState(dir) {
  try {
    return JSON.parse(await fsp.readFile(path.join(dir, stateFile()), 'utf8'));
  } catch {
    return { live: null, retired: [] };
  }
}

async function writeState(dir, state) {
  const temp = path.join(dir, `${stateFile()}.${process.pid}`);
  await fsp.writeFile(temp, `${JSON.stringify(state, null, 2)}\n`);
  await fsp.rename(temp, path.join(dir, stateFile()));
}

/** Deletes files retired more than a day ago, and leftovers of an interrupted download of this or another process. */
async function sweep(dir, state) {
  const now = Date.now();
  const keep = [];
  // Files another environment on this host still reads.
  const others = new Set();
  for (const name of await fsp.readdir(dir).catch(() => [])) {
    if (!/^state-[\w-]+\.json$/.test(name) || name === stateFile()) continue;
    try {
      const other = JSON.parse(await fsp.readFile(path.join(dir, name), 'utf8'));
      if (other.live && other.live.file) others.add(other.live.file);
      if (other.live && other.live.registries_file) others.add(other.live.registries_file);
      if (other.live?.venues?.manifest_file) others.add(other.live.venues.manifest_file);
      if (other.live?.venues?.data_file) others.add(other.live.venues.data_file);
    } catch {
      // A state file being rewritten is read again next hour.
    }
  }
  const active = new Set([
    state.live?.file,
    state.live?.registries_file,
    state.live?.venues?.manifest_file,
    state.live?.venues?.data_file,
  ].filter(Boolean));
  for (const old of state.retired || []) {
    // Back in use here: no longer retired. In use by another environment: retired, kept for now.
    if (active.has(old.file)) continue;
    if (!others.has(old.file) && now - Date.parse(old.at) > KEEP_OLD_MS) {
      await fsp.rm(path.join(dir, old.file), { force: true });
      logger.info('business_catalog.old_file_deleted', { file: old.file });
    } else {
      keep.push(old);
    }
  }
  state.retired = keep;
  for (const name of await fsp.readdir(dir).catch(() => [])) {
    if (!/\.part-\d+$/.test(name)) continue;
    const stat = await fsp.stat(path.join(dir, name)).catch(() => null);
    if (stat && now - stat.mtimeMs > 6 * HOUR_MS) await fsp.rm(path.join(dir, name), { force: true });
  }
}

async function freeBytes(dir) {
  const stat = await fsp.statfs(dir);
  return Number(stat.bavail) * Number(stat.bsize);
}

/**
 * Streams `body` (the compressed file) through a SHA-256 and gunzip straight into `file`, so the compressed copy never
 * takes disk beside the two search files; resolves with the SHA-256 of what was downloaded.
 */
async function download(body, file) {
  const hash = crypto.createHash('sha256');
  const tap = new Transform({
    transform(chunk, _encoding, done) {
      hash.update(chunk);
      done(null, chunk);
    },
  });
  await pipeline(body instanceof Readable ? body : Readable.from(body), tap, zlib.createGunzip(),
    fs.createWriteStream(file), { signal: AbortSignal.timeout(DOWNLOAD_TIMEOUT_MS) });
  return hash.digest('hex');
}

/** Streams an uncompressed blob from S3 into `file` while verifying its SHA-256. */
async function downloadRaw(body, file) {
  const hash = crypto.createHash('sha256');
  const tap = new Transform({
    transform(chunk, _encoding, done) {
      hash.update(chunk);
      done(null, chunk);
    },
  });
  await pipeline(body instanceof Readable ? body : Readable.from(body), tap,
    fs.createWriteStream(file), { signal: AbortSignal.timeout(DOWNLOAD_TIMEOUT_MS) });
  return hash.digest('hex');
}

// ---------------------------------------------------------------- local SSD OSM venues mirror

async function installVenuesRelease(store, dir, current, state) {
  const release = String(current.release || '');
  const mSpec = current.manifest || {};
  const dSpec = current.data || {};
  const mSha = String(mSpec.sha256 || '').toLowerCase();
  const dSha = String(dSpec.sha256 || '').toLowerCase();
  const mKey = String(mSpec.key || '');
  const dKey = String(dSpec.key || '');
  if (!/^[\w.-]{1,40}$/.test(release)
    || !/^[0-9a-f]{64}$/.test(mSha) || !/^search\/venues\/[\w.-]+\/[\w.-]+$/.test(mKey) || !(Number(mSpec.bytes) > 0)
    || !/^[0-9a-f]{64}$/.test(dSha) || !/^search\/venues\/[\w.-]+\/[\w.-]+$/.test(dKey)
    || !(Number(dSpec.gz_bytes) > 0 && Number(dSpec.bytes) > 0)) {
    throw new Error('search/venues/current.json names invalid release, keys, SHA-256 or sizes');
  }
  const manifestName = `venues-manifest-${release}-${mSha.slice(0, 12)}.json`;
  const dataName = `venues-${release}-${dSha.slice(0, 12)}.bin`;
  const manifestFile = path.join(dir, manifestName);
  const dataFile = path.join(dir, dataName);

  const needBytes = (fs.existsSync(manifestFile) ? 0 : Number(mSpec.bytes))
    + (fs.existsSync(dataFile) ? 0 : Number(dSpec.bytes));
  if (needBytes > 0) {
    const need = needBytes + DISK_MARGIN_BYTES;
    const free = await freeBytes(dir);
    if (free < need) {
      throw new Error(`not enough free disk for venues: ${Math.round(free / 1e6)} MB free, ${Math.round(need / 1e6)} MB needed`);
    }
  }

  if (!fs.existsSync(dataFile)) {
    const part = path.join(dir, `${dataName}.part-${process.pid}`);
    try {
      const started = Date.now();
      const got = await download(await store.read(dKey, { timeoutMs: DOWNLOAD_TIMEOUT_MS }), part);
      if (got !== dSha) throw new Error('the downloaded venues data file does not match search/venues/current.json SHA-256');
      const size = (await fsp.stat(part)).size;
      if (size !== Number(dSpec.bytes)) throw new Error(`venues decompressed to ${size} bytes, current.json says ${dSpec.bytes}`);
      await fsp.rename(part, dataFile);
      logger.info('business_catalog.venues_downloaded', { release, seconds: Math.round((Date.now() - started) / 1000), bytes: size });
    } finally {
      await fsp.rm(part, { force: true });
    }
  }
  if (!fs.existsSync(manifestFile)) {
    const part = path.join(dir, `${manifestName}.part-${process.pid}`);
    try {
      const got = await downloadRaw(await store.read(mKey, { timeoutMs: 60000 }), part);
      if (got !== mSha) throw new Error('the downloaded venues manifest does not match search/venues/current.json SHA-256');
      const size = (await fsp.stat(part)).size;
      if (size !== Number(mSpec.bytes)) throw new Error(`venues manifest size ${size}, current.json says ${mSpec.bytes}`);
      await fsp.rename(part, manifestFile);
    } finally {
      await fsp.rm(part, { force: true });
    }
  }

  // Hot-swap the venues reader onto the verified local SSD files (never blocks catalog queries).
  // eslint-disable-next-line global-require
  const venues = require('../geo/venues');
  venues.setLocalFiles({ manifestPath: manifestFile, dataPath: dataFile });

  const prev = state.live?.venues || null;
  const keepNames = new Set([manifestName, dataName]);
  const retired = (state.retired || []).filter((r) => !keepNames.has(r.file));
  for (const oldName of [prev?.manifest_file, prev?.data_file].filter(Boolean)) {
    if (!keepNames.has(oldName) && !retired.some((r) => r.file === oldName)) {
      retired.push({ file: oldName, at: new Date().toISOString() });
    }
  }
  const nextState = {
    live: {
      ...(state.live || {}),
      venues: {
        release,
        manifest_file: manifestName,
        manifest_sha256: mSha,
        data_file: dataName,
        data_sha256: dSha,
        at: new Date().toISOString(),
      },
    },
    retired,
  };
  await writeState(dir, nextState);
  logger.info('business_catalog.venues_swapped', { release, count: Number(current.count) || null });
  return nextState;
}

async function checkVenuesOnce(store, dir, state) {
  try {
    const current = await readJson(store, 'search/venues/current.json');
    const live = state.live?.venues || null;
    const wantDataSha = String(current.data?.sha256 || '').toLowerCase();
    const wantManifestSha = String(current.manifest?.sha256 || '').toLowerCase();
    const upToDate = live
      && live.release === current.release
      && live.data_sha256 === wantDataSha
      && live.manifest_sha256 === wantManifestSha
      && fs.existsSync(path.join(dir, live.data_file))
      && fs.existsSync(path.join(dir, live.manifest_file));
    if (!upToDate) {
      return await installVenuesRelease(store, dir, current, state);
    }
  } catch (err) {
    // Missing search/venues/current.json or transient S3 error never interrupts catalog updates (HTTPS fallback stays active).
    logger.debug('business_catalog.venues_check_skipped', { error: err.message });
  }
  return state;
}

// ---------------------------------------------------------------- one check

/** Writes a finished file out to the disk itself, so its final name never stands for a part of it. */
async function onDisk(file) {
  const handle = await fsp.open(file, 'r+');
  try { await handle.sync(); } finally { await handle.close(); }
}

/** Opens a downloaded file. One that SQLite finds damaged is deleted, so the next check downloads it again. */
function openDownloaded(file, sha256) {
  try {
    return catalog.openFile(file, { sha256 });
  } catch (err) {
    if (DAMAGED.has(err.errcode)) {
      logger.warn('business_catalog.damaged_file_deleted', { file: path.basename(file), error: err.message });
      fs.rmSync(file, { force: true });
    }
    throw err;
  }
}

async function ensureDownloaded(store, dir, release, spec, prefix) {
  const sha = String(spec.sha256 || '').toLowerCase();
  const key = String(spec.key || '');
  if (!/^[0-9a-f]{64}$/.test(sha) || !/^search\/[\w.-]+\/[\w.-]+$/.test(key)
    || !(Number(spec.gz_bytes) > 0 && Number(spec.bytes) > 0)) {
    throw new Error(`current.json names invalid ${prefix} key, SHA-256 or sizes`);
  }
  const finalName = `${prefix}-${release}-${sha.slice(0, 12)}.sqlite`;
  const finalFile = path.join(dir, finalName);
  // Cut short by a crash of the host, say: it would fail to open every hour.
  const there = await fsp.stat(finalFile).catch(() => null);
  if (there && there.size !== Number(spec.bytes)) {
    logger.warn('business_catalog.damaged_file_deleted', { file: finalName, bytes: there.size });
    await fsp.rm(finalFile, { force: true });
  }
  if (!fs.existsSync(finalFile)) {
    const sqlitePart = path.join(dir, `${finalName}.part-${process.pid}`);
    try {
      const started = Date.now();
      const got = await download(await store.read(key, { timeoutMs: DOWNLOAD_TIMEOUT_MS }), sqlitePart);
      if (got !== sha) throw new Error(`the downloaded ${prefix} file does not match current.json's SHA-256`);
      const size = (await fsp.stat(sqlitePart)).size;
      if (size !== Number(spec.bytes)) throw new Error(`${prefix} decompressed to ${size} bytes, current.json says ${spec.bytes}`);
      await onDisk(sqlitePart);
      await fsp.rename(sqlitePart, finalFile);
      logger.info('business_catalog.downloaded', { part: prefix, release, seconds: Math.round((Date.now() - started) / 1000), bytes: size });
    } finally {
      await fsp.rm(sqlitePart, { force: true });
    }
  }
  return { finalName, finalFile, sha };
}

async function installRelease(store, dir, current) {
  const release = String(current.release || '');
  const sha = String(current.sha256 || '').toLowerCase();
  const key = String(current.key || '');
  if (!/^[\w.-]{1,40}$/.test(release) || !/^[0-9a-f]{64}$/.test(sha) || !/^search\/[\w.-]+\/[\w.-]+$/.test(key)
    || !(Number(current.gz_bytes) > 0 && Number(current.bytes) > 0)) {
    throw new Error('current.json names no release, key, SHA-256 or sizes');
  }
  const regSpec = current.registries && current.registries.key ? current.registries : null;
  const regSha = regSpec ? String(regSpec.sha256 || '').toLowerCase() : null;
  const primaryName = `catalog-${release}-${sha.slice(0, 12)}.sqlite`;
  const regName = regSpec && /^[0-9a-f]{64}$/.test(regSha) ? `registries-${release}-${regSha.slice(0, 12)}.sqlite` : null;
  const needPrimary = fs.existsSync(path.join(dir, primaryName)) ? 0 : Number(current.bytes);
  const needReg = regSpec && (!regName || !fs.existsSync(path.join(dir, regName))) ? Number(regSpec.bytes || 0) : 0;
  if (needPrimary + needReg > 0) {
    const need = needPrimary + needReg + DISK_MARGIN_BYTES;
    const free = await freeBytes(dir);
    if (free < need) {
      throw new Error(`not enough free disk: ${Math.round(free / 1e6)} MB free, ${Math.round(need / 1e6)} MB needed`);
    }
  }
  const primary = await ensureDownloaded(store, dir, release, current, 'catalog');
  const reg = regSpec ? await ensureDownloaded(store, dir, release, regSpec, 'registries') : null;
  // Open and check both files before swapping; any failure leaves the live files untouched.
  const nextPrimary = openDownloaded(primary.finalFile, primary.sha);
  let nextReg = null;
  try {
    if (nextPrimary.release !== release) {
      throw new Error(`the file says release ${nextPrimary.release}, current.json ${release}`);
    }
    if (reg) {
      nextReg = openDownloaded(reg.finalFile, reg.sha);
      if (nextReg.release !== release) {
        throw new Error(`registries file says release ${nextReg.release}, current.json ${release}`);
      }
    }
  } catch (err) {
    nextPrimary.db.close();
    if (nextReg) nextReg.db.close();
    throw err;
  }
  const warmupSpan = tracing.startChildSpan('business_catalog.warmup');
  const warmup = catalog.warmupHandle(nextPrimary);
  const regWarmup = nextReg ? catalog.warmupHandle(nextReg) : { ms: 0, cells: 0 };
  const warmupMs = Math.round((warmup.ms + regWarmup.ms) * 10) / 10;
  tracing.endSpan(warmupSpan, false);
  const prevStatus = catalog.status();
  const oldFile = catalog.swap(nextPrimary, nextReg);
  try { require('../businessMap/exclusions').invalidate(); } catch { /* best-effort */ }
  const freeAfter = await freeBytes(dir).catch(() => null);
  metrics.recordBusinessCatalogStatus({
    rows: nextPrimary.rows + (nextReg ? nextReg.rows : 0),
    diskFreeBytes: freeAfter,
    builtAt: nextPrimary.built_at,
    warmupSeconds: warmupMs / 1000,
  });
  const fresh = await readState(dir);
  const keepNames = new Set([primary.finalName, reg?.finalName].filter(Boolean));
  const retired = (fresh.retired || []).filter((r) => !keepNames.has(r.file));
  const retire = (filePath) => {
    const name = filePath && path.dirname(filePath) === dir ? path.basename(filePath) : filePath;
    if (name && !keepNames.has(name) && !retired.some((r) => r.file === name)) {
      retired.push({ file: name, at: new Date().toISOString() });
    }
  };
  if (oldFile && path.dirname(oldFile) === dir) retire(oldFile);
  if (prevStatus.registries_path && path.dirname(prevStatus.registries_path) === dir) retire(prevStatus.registries_path);
  if (fresh.live?.file) retire(fresh.live.file);
  if (fresh.live?.registries_file) retire(fresh.live.registries_file);
  const prev = fresh.live?.venues ? { venues: fresh.live.venues } : {};
  const state = {
    live: {
      ...prev,
      release,
      file: primary.finalName,
      sha256: primary.sha,
      ...(reg ? { registries_file: reg.finalName, registries_sha256: reg.sha } : {}),
      at: new Date().toISOString(),
    },
    retired,
  };
  await writeState(dir, state);
  logger.info('business_catalog.swapped', {
    release,
    rows: nextPrimary.rows + (nextReg ? nextReg.rows : 0),
    warmup_ms: warmupMs,
    registries_warmup_ms: regWarmup.ms,
    warmup_cells: warmup.cells,
  });
  return state;
}

async function checkOnce(store, dir) {
  let state = await readState(dir);
  try {
    const current = await readJson(store, 'search/current.json');
    const status = catalog.status();
    const wantRegSha = current.registries?.sha256 ? String(current.registries.sha256).toLowerCase() : null;
    const upToDate = status.available
      && status.release === current.release
      && status.sha256 === String(current.sha256 || '').toLowerCase()
      && (status.registries_sha256 || null) === wantRegSha;
    if (!upToDate) {
      state = await installRelease(store, dir, current);
    }
  } catch (err) {
    logger.warn('business_catalog.check_failed', { error: err.message, keeping: catalog.status().release });
  }
  state = await checkVenuesOnce(store, dir, state);
  try {
    await sweep(dir, state);
    await writeState(dir, state);
  } catch (err) {
    logger.warn('business_catalog.sweep_failed', { error: err.message });
  }
  const liveStatus = catalog.status();
  if (liveStatus.available) {
    const freeAfter = await freeBytes(dir).catch(() => null);
    metrics.recordBusinessCatalogStatus({
      rows: liveStatus.rows,
      diskFreeBytes: freeAfter,
      builtAt: liveStatus.built_at,
    });
  }
}

/** Both files opened, or neither: { primary, registries }. */
function openBoth(primary, openRegistries) {
  try {
    return { primary, registries: openRegistries() };
  } catch (err) {
    primary.db.close();
    throw err;
  }
}

/** The files a state names as live. */
const openLive = (dir, live) => openBoth(catalog.openFile(path.join(dir, live.file), { sha256: live.sha256 }), () => (live.registries_file
  ? catalog.openFile(path.join(dir, live.registries_file), { sha256: live.registries_sha256 }) : null));

/** BUSINESS_CATALOG_PATH's file, with the registries beside it if there are any. */
const openLocal = (file) => openBoth(catalog.openFile(file), () => catalog.openSiblingRegistries(file));

/** Opens the file(s) this server last swapped to, so a restart serves at once instead of waiting for the bucket. */
async function openLastGood(dir) {
  const state = await readState(dir);
  if (!state.live || !state.live.file) return;
  try {
    const { primary: opened, registries: openedReg } = openLive(dir, state.live);
    const warmup = catalog.warmupHandle(opened);
    const regWarmup = openedReg ? catalog.warmupHandle(openedReg) : { ms: 0, cells: 0 };
    const warmupMs = Math.round((warmup.ms + regWarmup.ms) * 10) / 10;
    catalog.swap(opened, openedReg);
    const freeAfter = await freeBytes(dir).catch(() => null);
    metrics.recordBusinessCatalogStatus({
      rows: opened.rows + (openedReg ? openedReg.rows : 0),
      diskFreeBytes: freeAfter,
      builtAt: opened.built_at,
      warmupSeconds: warmupMs / 1000,
    });
    logger.info('business_catalog.opened', {
      release: opened.release,
      rows: opened.rows + (openedReg ? openedReg.rows : 0),
      warmup_ms: warmupMs,
      registries_warmup_ms: regWarmup.ms,
    });
  } catch (err) {
    logger.warn('business_catalog.open_failed', { error: err.message });
  }
  if (state.live?.venues?.manifest_file && state.live?.venues?.data_file) {
    const manifestPath = path.join(dir, state.live.venues.manifest_file);
    const dataPath = path.join(dir, state.live.venues.data_file);
    if (fs.existsSync(manifestPath) && fs.existsSync(dataPath)) {
      try {
        // eslint-disable-next-line global-require
        require('../geo/venues').setLocalFiles({ manifestPath, dataPath });
      } catch (err) {
        logger.warn('business_catalog.venues_open_failed', { error: err.message });
      }
    }
  }
}

/**
 * Starts the catalog: the local file (plus optional sibling registries.sqlite), or the bucket's current release and an
 * hourly check. Safe to call when nothing is configured (it logs once and the catalog answers unavailable).
 */
function start() {
  if (timer || checking) return;
  const localFile = env('BUSINESS_CATALOG_PATH');
  if (localFile) {
    try {
      const { primary, registries } = openLocal(path.resolve(localFile));
      catalog.swap(primary, registries);
      logger.info('business_catalog.opened', catalog.status());
    } catch (err) {
      logger.warn('business_catalog.open_failed', { error: err.message });
    }
    return;
  }
  const store = storeFromEnv();
  if (!store) {
    logger.info('business_catalog.not_configured');
    return;
  }
  const dir = dirOf();
  const run = async () => {
    if (checking) return;
    checking = (async () => {
      try {
        await fsp.mkdir(dir, { recursive: true });
        if (!catalog.status().available) await openLastGood(dir);
        await checkOnce(store, dir);
      } catch (err) {
        logger.warn('business_catalog.check_failed', { error: err.message });
      }
    })();
    try { await checking; } finally { checking = null; }
  };
  run();
  timer = setInterval(run, HOUR_MS);
  timer.unref();
}

/**
 * Runs a job with the catalog open. The API has it open all the time (start). The worker, which runs the nightly jobs,
 * opens the API's current file for as long as the job takes; one job at a time, since it closes the file afterwards.
 * With no file yet the job runs all the same, and the catalog answers unavailable.
 */
async function withCatalog(job) {
  if (catalog.status().available) return job();
  const localFile = env('BUSINESS_CATALOG_PATH');
  const { live } = await readState(dirOf());
  if (!localFile && !live?.file) return job();
  const { primary, registries } = localFile ? openLocal(path.resolve(localFile)) : openLive(dirOf(), live);
  catalog.swap(primary, registries);
  try {
    return await job();
  } finally {
    catalog.close();
  }
}

function stop() {
  if (timer) clearInterval(timer);
  timer = null;
  catalog.close();
}

module.exports = { start, stop, withCatalog, _checkNow: async () => { const s = storeFromEnv(); if (s) await checkOnce(s, dirOf()); } };
