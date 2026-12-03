'use strict';
// Runs SQL with the DuckDB command-line tool (the workflow installs a pinned copy; DUCKDB names the binary), as
// scripts/property-index/sources/address/overture.cjs does. One working database file keeps the tables between
// steps, so a step can be rerun on its own while the build is being worked on.

const { spawn } = require('node:child_process');

/** Overture's bucket is public. A storage key in the environment isn't Overture's to see, and DuckDB would sign with it and be refused. */
function anonymous() {
  return Object.fromEntries(Object.entries(process.env).filter(([name]) => !name.startsWith('AWS_')));
}

// Settings every run shares; BUSINESS_CATALOG_DUCK_MEMORY and BUSINESS_CATALOG_DUCK_TMP bound the build on a small
// machine (the workflow's runner has 16 GB of memory).
function prelude(settings) {
  const all = {
    s3_region: 'us-west-2',
    preserve_insertion_order: false,
    ...(process.env.BUSINESS_CATALOG_DUCK_MEMORY ? { memory_limit: process.env.BUSINESS_CATALOG_DUCK_MEMORY } : {}),
    ...(process.env.BUSINESS_CATALOG_DUCK_TMP ? { temp_directory: process.env.BUSINESS_CATALOG_DUCK_TMP } : {}),
    ...settings,
  };
  return Object.entries(all)
    .map(([name, value]) => `SET ${name}=${typeof value === 'string' ? `'${value}'` : value};`)
    .join('\n');
}

/**
 * Runs `sql` against `db` (a DuckDB file, or ':memory:') and resolves with what it printed as CSV. The SQL goes in on
 * DuckDB's standard input, so nothing in it (a token) shows in the process list. DuckDB's own errors name files and
 * SQL, not rows, so the first lines of them go in the thrown error, with each of `secrets` blanked.
 */
function duck(sql, { db = ':memory:', settings = {}, secrets = [] } = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.env.DUCKDB || 'duckdb', ['-csv', '-bail', db], {
      stdio: ['pipe', 'pipe', 'pipe'],
      env: anonymous(),
    });
    let out = '';
    let err = '';
    child.stdout.setEncoding('utf8');
    child.stderr.setEncoding('utf8');
    child.stdout.on('data', (text) => { out += text; });
    child.stderr.on('data', (text) => { if (err.length < 4000) err += text; });
    child.on('error', reject);
    child.on('close', (code) => {
      if (code === 0 && !/^[A-Za-z ]*Error:/m.test(err)) return resolve(out);
      let said = err.split('\n').filter(Boolean).slice(0, 3).join(' | ').slice(0, 600);
      for (const secret of secrets) if (secret) said = said.split(secret).join('***');
      return reject(new Error(`DuckDB exited ${code}: ${said}`));
    });
    child.stdin.end(`${prelude(settings)}\n${sql};\n`);
  });
}

/** Parses DuckDB's CSV output (simple values only: numbers and plain words) into objects. */
function rowsOf(csv) {
  const lines = csv.split('\n').filter(Boolean);
  if (!lines.length) return [];
  const header = lines[0].split(',');
  return lines.slice(1).map((line) => {
    const fields = line.split(',');
    return Object.fromEntries(header.map((name, i) => {
      const value = fields[i];
      if (value === undefined || value === 'NULL' || value === '') return [name, null];
      return [name, /^-?\d+(?:\.\d+)?$/.test(value) ? Number(value) : value];
    }));
  });
}

/** A SQL string literal. */
const literal = (value) => `'${String(value).replace(/'/g, "''")}'`;

module.exports = { duck, rowsOf, literal, anonymous };
