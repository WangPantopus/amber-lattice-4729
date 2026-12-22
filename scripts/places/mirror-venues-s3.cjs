#!/usr/bin/env node
// Mirrors the built OpenStreetMap venues index (venues-manifest.json + venues-<date>.bin) into the private
// BUSINESS_CATALOG_BUCKET under search/venues/ so API instances sync it onto local SSD via businessCatalog/watcher.js
// instead of making live HTTPS range requests to GitHub Releases. Under search/, because that is all the servers' key
// may read in the bucket.
//
//   node scripts/places/mirror-venues-s3.cjs <places-index dir>
//
// Reads BUSINESS_CATALOG_BUCKET (and standard AWS_* env vars). When BUSINESS_CATALOG_BUCKET is unset (PRs, forks,
// local builds without S3), exits 0 cleanly without uploading anything.
'use strict';

const fs = require('node:fs');
const fsp = require('node:fs/promises');
const path = require('node:path');
const zlib = require('node:zlib');
const crypto = require('node:crypto');
const { pipeline } = require('node:stream/promises');
const { execFileSync } = require('node:child_process');

async function sha256File(file) {
  const hash = crypto.createHash('sha256');
  await pipeline(fs.createReadStream(file), hash);
  return hash.digest('hex');
}

async function gzipFile(src, dest) {
  await pipeline(fs.createReadStream(src), zlib.createGzip({ level: 6 }), fs.createWriteStream(dest));
}

function s3Copy(src, destUri) {
  execFileSync('aws', ['s3', 'cp', src, destUri, '--only-show-errors'], { stdio: 'inherit' });
}

async function main() {
  const dir = process.argv[2];
  if (!dir) throw new Error('usage: mirror-venues-s3.cjs <places-index dir>');
  const bucket = (process.env.BUSINESS_CATALOG_BUCKET || '').trim().replace(/^s3:\/\//, '').replace(/\/+$/, '');
  if (!bucket) {
    console.log('BUSINESS_CATALOG_BUCKET is not set; skipping S3 venues mirror.');
    return;
  }

  const manifestFile = path.join(dir, 'venues-manifest.json');
  const manifest = JSON.parse(await fsp.readFile(manifestFile, 'utf8'));
  const dataName = String(manifest.data || '');
  if (!/^venues-[0-9]{8}\.bin$/.test(dataName)) {
    throw new Error(`Unexpected venues data filename in venues-manifest.json: ${dataName}`);
  }
  const dataFile = path.join(dir, dataName);
  const dateStamp = dataName.slice('venues-'.length, 'venues-'.length + 8);
  const release = `${dateStamp.slice(0, 4)}-${dateStamp.slice(4, 6)}-${dateStamp.slice(6, 8)}`;

  const gzFile = path.join(dir, `${dataName}.gz`);
  const pointerFile = path.join(dir, 'venues-current.json');
  try {
    await gzipFile(dataFile, gzFile);
    const [manifestSha, manifestStat, binStat, gzSha, gzStat] = await Promise.all([
      sha256File(manifestFile),
      fsp.stat(manifestFile),
      fsp.stat(dataFile),
      sha256File(gzFile),
      fsp.stat(gzFile),
    ]);

    const manifestKey = `search/venues/${release}/venues-manifest.json`;
    const dataKey = `search/venues/${release}/${dataName}.gz`;
    const pointer = {
      release,
      built_at: new Date().toISOString(),
      count: Number(manifest.count) || 0,
      manifest: {
        key: manifestKey,
        sha256: manifestSha,
        bytes: manifestStat.size,
      },
      data: {
        key: dataKey,
        filename: dataName,
        sha256: gzSha,
        gz_bytes: gzStat.size,
        bytes: binStat.size,
      },
    };
    await fsp.writeFile(pointerFile, `${JSON.stringify(pointer, null, 2)}\n`);

    // Upload blobs first, then atomic current.json pointer last so readers never see a half-published release.
    s3Copy(gzFile, `s3://${bucket}/${dataKey}`);
    s3Copy(manifestFile, `s3://${bucket}/${manifestKey}`);
    s3Copy(pointerFile, `s3://${bucket}/search/venues/current.json`);
    console.log(`Mirrored venues ${release} (${pointer.count} elements, ${Math.round(gzStat.size / 1e6)} MB gz) to s3://${bucket}/search/venues/`);
  } finally {
    await fsp.rm(gzFile, { force: true }).catch(() => {});
    await fsp.rm(pointerFile, { force: true }).catch(() => {});
  }
}

main().catch((err) => {
  console.error(err.message);
  process.exitCode = 1;
});
