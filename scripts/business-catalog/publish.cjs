#!/usr/bin/env node
// Copies a business catalog build (scripts/business-catalog/build.cjs) to the private bucket in the plan's layout
// (plan 3.C), and fetches the last good build's ids and report before a build. Uses the AWS command-line tool, which
// the workflow's runner has; BUSINESS_CATALOG_BUCKET names the bucket (us-west-2).
//
//   node scripts/business-catalog/publish.cjs previous --out <dir>
//       Fetches search/current.json and the build it names (ids.parquet, report.json) into <dir>/previous/, so the
//       build gives every business its id and the checks compare with it, and the copies it read of AllThePlaces and of
//       every registry into the raw folder, for the store finders and portals that don't answer this time. Nothing there
//       yet: a first build.
//   node scripts/business-catalog/publish.cjs manual --out <dir>
//       Fetches the files a person downloads, because their site forbids programs, from manual/<source>/ to
//       <dir>/manual/<source>/. Illinois: manual/il_sos/ holds cdxallmst.zip, cdxallnam.zip, llcallmst.zip, llcallnam.zip.
//   node scripts/business-catalog/publish.cjs publish --out <dir> --raw <dir>
//       Uploads raw/<source>/<date>/ (files not already there), build/<YYYY-MM>/ and search/<YYYY-MM>/, and last of
//       all search/current.json, which is what servers follow. A build the checks refused (in <dir>/quarantine) goes
//       to quarantine/<YYYY-MM>/ and current.json is left alone.
//
// Without the bucket set it does nothing and says so: a build on a fork or a laptop publishes nothing.
'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const log = (line) => console.log(`${new Date().toISOString()} ${line}`);

function aws(args, { allowMissing = false } = {}) {
  // --only-show-errors belongs to `aws s3`; `aws s3api` stops at it.
  const quiet = args[0] === 's3' ? ['--only-show-errors'] : [];
  const result = spawnSync('aws', [...args, '--region', process.env.BUSINESS_CATALOG_REGION || 'us-west-2', ...quiet],
    { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
  if (result.status !== 0) {
    const said = (result.stderr || '').split('\n').filter(Boolean)[0] || `exit ${result.status}`;
    if (allowMissing && /404|Not Found|NoSuchKey|does not exist/i.test(said)) return null;
    throw new Error(`aws ${args.slice(0, 2).join(' ')} failed: ${said.slice(0, 200)}`);
  }
  return result.stdout;
}

function parseArgs(argv) {
  const opts = { command: argv[0] };
  for (let i = 1; i < argv.length; i += 1) {
    if (argv[i] === '--out') opts.out = path.resolve(argv[++i]);
    else if (argv[i] === '--raw') opts.raw = path.resolve(argv[++i]);
    else throw new Error(`Unknown argument ${argv[i]}`);
  }
  if (!['previous', 'manual', 'publish'].includes(opts.command) || !opts.out) {
    throw new Error('usage: publish.cjs previous|manual|publish --out <dir> [--raw <dir>]');
  }
  opts.raw = opts.raw || path.join(opts.out, 'raw');
  return opts;
}

function previous(bucket, out, raw) {
  const dir = path.join(out, 'previous');
  fs.mkdirSync(dir, { recursive: true });
  const currentFile = path.join(dir, 'current.json');
  if (aws(['s3', 'cp', `s3://${bucket}/search/current.json`, currentFile], { allowMissing: true }) === null) {
    log('No search/current.json in the bucket: this is the first build.');
    return;
  }
  const { release } = JSON.parse(fs.readFileSync(currentFile, 'utf8'));
  if (!/^\d{4}-\d{2}$/.test(release || '')) throw new Error('current.json names no release');
  for (const name of ['report.json', 'ids.parquet']) {
    aws(['s3', 'cp', `s3://${bucket}/build/${release}/${name}`, path.join(dir, name)]);
  }
  log(`Fetched the ${release} build's ids and report.`);
  const { sources } = JSON.parse(fs.readFileSync(path.join(dir, 'report.json'), 'utf8'));
  const copies = [sources?.alltheplaces?.file, ...Object.values(sources?.registries || {}).map((source) => source.file)]
    .filter((copy) => /^raw\/\w+\/\d{4}-\d{2}-\d{2}\/[\w.-]+\.parquet$/.test(copy || ''));
  let fetched = 0;
  for (const copy of copies) {
    const file = path.join(raw, copy.slice('raw/'.length));
    fs.mkdirSync(path.dirname(file), { recursive: true });
    try {
      aws(['s3', 'cp', `s3://${bucket}/${copy}`, file]);
      fetched += 1;
    } catch (err) {
      // Good to have, not needed: without it a broken store finder or portal just has the rows it came back with.
      log(`Going on without ${copy}: ${err.message}`);
    }
  }
  log(`Fetched ${fetched} of the ${copies.length} source copies it read.`);
}

function manual(bucket, out) {
  for (const [source, files] of Object.entries(require('./sources/registries.cjs').manualFiles())) {
    const dir = path.join(out, 'manual', source);
    fs.mkdirSync(dir, { recursive: true });
    const missing = Object.values(files).filter((name) => {
      try {
        return aws(['s3', 'cp', `s3://${bucket}/manual/${source}/${name}`, path.join(dir, name)], { allowMissing: true }) === null;
      } catch (err) {
        // S3 also says "denied" of a file that isn't there. The build goes on without the source, and its checks notice.
        log(`Going on without manual/${source}/${name}: ${err.message}`);
        return true;
      }
    });
    log(missing.length ? `manual/${source}/ doesn't have ${missing.join(', ')}` : `Fetched the ${Object.keys(files).length} files of manual/${source}/.`);
  }
}

function publish(bucket, out, raw) {
  const quarantined = fs.existsSync(path.join(out, 'quarantine', 'build'));
  const home = quarantined ? path.join(out, 'quarantine') : out;
  const months = fs.existsSync(path.join(home, 'build')) ? fs.readdirSync(path.join(home, 'build')) : [];
  if (months.length !== 1) throw new Error(`expected one build under ${home}/build, found ${months.length}`);
  const month = months[0];
  const prefix = quarantined ? `quarantine/${month}` : null;
  // Raw copies are never rewritten: an existing key is left as it is.
  if (fs.existsSync(raw)) {
    for (const source of fs.readdirSync(raw)) {
      for (const date of fs.readdirSync(path.join(raw, source))) {
        for (const name of fs.readdirSync(path.join(raw, source, date))) {
          if (!name.endsWith('.parquet')) continue;
          const key = `raw/${source}/${date}/${name}`;
          const there = aws(['s3api', 'head-object', '--bucket', bucket, '--key', key], { allowMissing: true });
          if (there !== null) continue;
          aws(['s3', 'cp', path.join(raw, source, date, name), `s3://${bucket}/${key}`]);
          log(`uploaded ${key}`);
        }
      }
    }
  }
  for (const name of ['businesses.parquet', 'ids.parquet', 'flagged_addresses.parquet', 'report.json']) {
    const localFile = path.join(home, 'build', month, name);
    if (!fs.existsSync(localFile)) {
      if (name === 'flagged_addresses.parquet') continue;
      throw new Error(`missing build artifact ${name}`);
    }
    const key = prefix ? `${prefix}/build/${name}` : `build/${month}/${name}`;
    aws(['s3', 'cp', localFile, `s3://${bucket}/${key}`]);
    log(`uploaded ${key}`);
  }
  // Each build's files have names of their own (build.cjs), so a second one in a month never replaces the file servers are
  // told to read: until current.json is written below, everything it names is still there.
  const current = quarantined ? null : JSON.parse(fs.readFileSync(path.join(out, 'search', 'current.json'), 'utf8'));
  const searchKey = prefix ? `${prefix}/search/catalog.sqlite.gz` : current.key;
  aws(['s3', 'cp', path.join(home, 'search', month, 'catalog.sqlite.gz'), `s3://${bucket}/${searchKey}`]);
  log(`uploaded ${searchKey}`);
  const regGz = path.join(home, 'search', month, 'registries.sqlite.gz');
  if (fs.existsSync(regGz)) {
    const regKey = prefix ? `${prefix}/search/registries.sqlite.gz` : current.registries.key;
    aws(['s3', 'cp', regGz, `s3://${bucket}/${regKey}`]);
    log(`uploaded ${regKey}`);
  }
  if (quarantined) {
    log(`The checks refused this build: it is in quarantine/${month}/ and search/current.json is unchanged.`);
    process.exitCode = 2;
    return;
  }
  // Last: servers follow this file, so everything it names is already there.
  aws(['s3', 'cp', path.join(out, 'search', 'current.json'), `s3://${bucket}/search/current.json`,
    '--content-type', 'application/json', '--cache-control', 'no-cache']);
  log(`search/current.json now names ${month}.`);
}

function main() {
  const opts = parseArgs(process.argv.slice(2));
  const bucket = (process.env.BUSINESS_CATALOG_BUCKET || '').trim().replace(/^s3:\/\//, '').replace(/\/+$/, '');
  if (!bucket) {
    log('BUSINESS_CATALOG_BUCKET is not set: nothing is read from or written to S3.');
    return;
  }
  if (opts.command === 'previous') previous(bucket, opts.out, opts.raw);
  else if (opts.command === 'manual') manual(bucket, opts.out);
  else publish(bucket, opts.out, opts.raw);
}

try {
  main();
} catch (error) {
  console.error(`${new Date().toISOString()} ${error.message}`);
  process.exitCode = 1;
}
