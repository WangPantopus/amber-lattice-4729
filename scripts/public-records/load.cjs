#!/usr/bin/env node
'use strict';

// Loads one public registry into a LOCAL database's PublicBusinessRecord, through the same loader the nightly job uses
// (backend/services/publicRecords): terms check, raw copy (when BUSINESS_CATALOG_BUCKET is set), the 90% drop guard,
// gone marking, home-like rules. For filling a development stack; it refuses a database that isn't on this machine.
//
//   node scripts/public-records/load.cjs --list
//   node scripts/public-records/load.cjs --source wa_lni_contractor
//   node scripts/public-records/load.cjs --source irs_eo_bmf --states WA,OR,CA --dry-run
//   node scripts/public-records/load.cjs --source or_ccb --file active=/path/to/active.csv --limit 500
//
// Options
//   --source <key>        a key from backend/config/publicRecordSources.js (--list shows them)
//   --dry-run             fetch, read, stage and count; write nothing
//   --limit <n>           stop after n records (never marks rows gone, never guarded); for a quick partial stack
//   --states <list|ALL>   the states a national source keeps, or a state registry to allow (default WA,OR)
//   --types <list>        NPPES: organization,individual (default both)
//   --all-rows            keep inactive rows too (national sources; default active only)
//   --file <role>=<path>  read an already-downloaded file instead of fetching it (repeatable; --list shows roles)
//   --allow-drop          load a read the 90% guard would quarantine (after a person checked why it shrank)
//   --allow-unverified-terms  load a source whose terms aren't verified yet (local measuring only; the nightly job never can)
//   --env <path>          the env file with DATABASE_URL (default backend/.env)
//
// Downloads go to a temporary folder and are deleted after the load. Owner names never print: the report is counts.
const path = require('node:path');
const fs = require('node:fs');

const ROOT = path.resolve(__dirname, '..', '..');
const BACKEND = path.join(ROOT, 'backend');

function parse(argv) {
  const options = { files: {}, flags: new Set() };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    const next = () => {
      i += 1;
      if (i >= argv.length) throw new Error(`${arg} needs a value`);
      return argv[i];
    };
    if (arg === '--source') options.source = next();
    else if (arg === '--limit') options.limit = Number(next());
    else if (arg === '--states') options.states = next();
    else if (arg === '--types') options.types = next();
    else if (arg === '--env') options.env = next();
    else if (arg === '--file') {
      const [role, ...rest] = next().split('=');
      if (!role || !rest.length) throw new Error('--file takes <role>=<path>');
      options.files[role] = path.resolve(rest.join('='));
    } else if (['--dry-run', '--allow-drop', '--allow-unverified-terms', '--all-rows', '--list', '--help'].includes(arg)) options.flags.add(arg);
    else throw new Error(`unknown option ${arg}`);
  }
  return options;
}

function localDatabase(url) {
  try {
    const host = new URL(url).hostname;
    return ['127.0.0.1', 'localhost', '::1', '[::1]', 'host.docker.internal'].includes(host);
  } catch {
    return false;
  }
}

async function main() {
  const options = parse(process.argv.slice(2));
  if (options.flags.has('--help')) {
    process.stdout.write(fs.readFileSync(__filename, 'utf8').split('\n').filter((line) => line.startsWith('//')).map((line) => line.slice(3)).join('\n') + '\n');
    return 0;
  }
  const envFile = path.resolve(options.env || path.join(BACKEND, '.env'));
  if (fs.existsSync(envFile)) require(require.resolve('dotenv', { paths: [BACKEND] })).config({ path: envFile, quiet: true });

  const config = require(path.join(BACKEND, 'config', 'publicRecordSources'));
  if (options.flags.has('--list')) {
    for (const [key, source] of Object.entries(config.SOURCES)) {
      const scope = config.scopeFor(key);
      const reader = (() => { try { return require(path.join(BACKEND, 'services', 'publicRecords', 'sources'))[key]; } catch { return null; } })();
      const roles = reader && reader.files ? reader.files(scope).map((file) => file.role).join(',') : '';
      console.log(`${key.padEnd(18)} ${source.label.padEnd(36)} wave ${source.wave} ${source.cadence.padEnd(9)} ${source.fetch.padEnd(8)} ${reader ? `files: ${roles || '(reads its API)'}` : 'no reader yet'}${config.refusal(key) ? `  REFUSED: ${config.refusal(key)}` : ''}`);
    }
    return 0;
  }
  if (!options.source) throw new Error('--source is required (--list shows the sources)');
  if (!process.env.DATABASE_URL) throw new Error(`DATABASE_URL is not set (looked in ${envFile})`);
  if (!localDatabase(process.env.DATABASE_URL) && process.env.PUBLIC_RECORDS_ALLOW_HOSTED !== '1') {
    throw new Error('DATABASE_URL is not a database on this machine. This CLI fills local stacks; hosted loading is the nightly job\'s, switched on by the founder.');
  }
  for (const [role, file] of Object.entries(options.files)) {
    if (!fs.existsSync(file)) throw new Error(`--file ${role}: ${file} does not exist`);
  }

  const { loadSource } = require(path.join(BACKEND, 'services', 'publicRecords', 'loader'));
  const scope = {};
  if (options.states) scope.states = options.states;
  if (options.types) scope.types = options.types;
  if (options.flags.has('--all-rows')) scope.activeOnly = false;
  const started = Date.now();
  const report = await loadSource(options.source, {
    files: Object.keys(options.files).length ? options.files : undefined,
    dryRun: options.flags.has('--dry-run'),
    limit: options.limit,
    allowDrop: options.flags.has('--allow-drop'),
    allowUnverifiedTerms: options.flags.has('--allow-unverified-terms'),
    scope: Object.keys(scope).length ? scope : undefined,
  });
  const { changes, raw, ...counts } = report;
  console.log(JSON.stringify({
    ...counts,
    raw: (raw || []).map(({ role, bytes, kept }) => ({ role, bytes, kept: kept || null })),
    linked_changes: changes ? changes.length : 0,
    seconds: Math.round((Date.now() - started) / 100) / 10,
  }, null, 2));
  await require(path.join(BACKEND, 'services', 'publicRecords', 'db')).close();
  return ['loaded', 'dry_run'].includes(report.status) ? 0 : 1;
}

main().then((code) => process.exit(code), (error) => {
  console.error(`public-records load: ${error.message}`);
  process.exit(2);
});
