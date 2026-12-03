'use strict';

/**
 * Loads one public registry into PublicBusinessRecord (plan Layer B; contract 03 §3.2; 07-data-design §4, §9.1).
 *
 *   1. Refuses a source whose terms are not verified (config/publicRecordSources.js).
 *   2. Fetches its whole files to disk and keeps the untouched copy in S3 first (raw/<source>/<YYYY-MM-DD>/).
 *   3. Streams each file into this session's temporary tables, a page of rows at a time, and lets the source's reader
 *      join and fold them there (several rows per licence, the WA bond and insurance files): memory stays flat.
 *   4. Marks home-like every staged record at the address of a Pantopus home (the fail-closed household rule).
 *   5. The 90% drop guard: a read with fewer than 90% of the rows the last good load left live is quarantined.
 *      Nothing is written, ops are alerted (utils/logger + services/alertingService), and a note goes to S3.
 *   6. Upserts by (source, source_id), writing only rows that changed; a row missing from a full read gets gone_at
 *      (never deleted); a row that comes back loses it.
 *   7. Notes each change to a linked business's record (status, licence end, bond, insurance) for the business file
 *      alerts (jobs/businessFileAlerts.js).
 *
 * Every load leaves one log line of counts. No row's values are ever logged.
 */

const fsp = require('node:fs/promises');
const path = require('node:path');
const logger = require('../../utils/logger');
const config = require('../../config/publicRecordSources');
const db = require('./db');
const download = require('./download');
const { csvRows, TruncatedFileError } = require('./csv');
const normalize = require('./normalize');
const state = require('./state');

const BATCH = 2000;
const UPSERT_CHUNK = 5000;
const DROP_GUARD = 0.9;

const STAGE_COLUMNS = `
  source_id text PRIMARY KEY,
  kind text NOT NULL,
  name text NOT NULL,
  name_folded text NOT NULL,
  address text,
  city text,
  state text,
  zipcode text,
  address_hash varchar(64),
  phone_e164 text,
  website_domain text,
  status text,
  status_at date,
  valid_from date,
  valid_until date,
  is_individual boolean NOT NULL DEFAULT false,
  is_home_like boolean NOT NULL DEFAULT false,
  identifiers jsonb NOT NULL DEFAULT '{}'::jsonb,
  facts jsonb NOT NULL DEFAULT '{}'::jsonb,
  private_people jsonb NOT NULL DEFAULT '[]'::jsonb,
  source_updated_at timestamptz`;

const COLUMNS = ['kind', 'name', 'name_folded', 'address', 'city', 'state', 'zipcode', 'address_hash', 'phone_e164',
  'website_domain', 'status', 'status_at', 'valid_from', 'valid_until', 'is_individual', 'is_home_like', 'identifiers',
  'facts', 'private_people', 'source_updated_at'];

/** A read that must not be used: kept aside, nothing written. */
class QuarantineError extends Error {}

const readers = () => require('./sources');

/**
 * A staged record from a reader's fields. Computes the fold, the hash, the phone and the home-like flag the same way
 * for every source.
 */
function makeRecord(fields) {
  const address = normalize.streetLine(fields.address, fields.address2);
  const city = normalize.clean(fields.city);
  const st = normalize.state(fields.state);
  const zip = normalize.zipcode(fields.zipcode);
  const isIndividual = Boolean(fields.is_individual);
  const name = normalize.clean(fields.name) || normalize.clean(fields.source_id);
  return {
    source_id: String(fields.source_id).trim(),
    kind: fields.kind,
    name,
    name_folded: normalize.nameFolded(name),
    address,
    city,
    state: st,
    zipcode: zip,
    address_hash: normalize.addressHash({ address: fields.address, address2: fields.address2, city, state: st, zipcode: zip }),
    phone_e164: normalize.normalizePhone(fields.phone),
    website_domain: normalize.clean(fields.website_domain),
    status: normalize.clean(fields.status),
    status_at: fields.status_at || null,
    valid_from: fields.valid_from || null,
    valid_until: fields.valid_until || null,
    is_individual: isIndividual,
    is_home_like: fields.is_home_like === true || normalize.homeLike({
      address: fields.address, address2: fields.address2, isIndividual, kind: fields.kind, serviceArea: fields.service_area,
    }),
    identifiers: normalize.compact(fields.identifiers || {}),
    facts: normalize.compact(fields.facts || {}),
    private_people: normalize.people(fields.private_people || []),
    source_updated_at: fields.source_updated_at || null,
  };
}

/** A batch writer into a temporary table, a page of rows per statement. */
function tableWriter(client, table) {
  let rows = [];
  let written = 0;
  const flush = async () => {
    if (!rows.length) return;
    const page = rows;
    rows = [];
    const result = await client.query(
      `INSERT INTO pg_temp.${table} SELECT * FROM jsonb_populate_recordset(NULL::pg_temp.${table}, $1::jsonb) ON CONFLICT DO NOTHING`,
      [JSON.stringify(page)],
    );
    written += result.rowCount;
  };
  return {
    async add(row) {
      rows.push(row);
      if (rows.length >= BATCH) await flush();
    },
    flush,
    get written() { return written; },
  };
}

const todayIso = (now) => now.toISOString().slice(0, 10);

/** The linked rows of a source, for comparing before and after. */
async function linkedRows(client, source) {
  const { rows } = await client.query(
    `SELECT id, source_id, business_user_id, status, valid_until::text AS valid_until, gone_at IS NOT NULL AS gone,
            facts->'licence' AS licence, facts->'bond' AS bond, facts->'insurance' AS insurance
       FROM public."PublicBusinessRecord"
      WHERE source = $1 AND business_user_id IS NOT NULL`,
    [source],
  );
  return rows;
}

const pick = (fact) => (fact ? { status: fact.status || null, expires: fact.expires || null, cancelled: fact.cancelled || null } : null);
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

/** What changed on each linked record: status, the licence's end, the bond, the insurance. */
function linkedChanges(before, after, { source, at }) {
  const afterById = new Map(after.map((row) => [row.id, row]));
  const changes = [];
  for (const old of before) {
    const now = afterById.get(old.id);
    if (!now || now.business_user_id !== old.business_user_id) continue;
    const base = { record_id: old.id, business_user_id: old.business_user_id, source, at };
    const oldStatus = old.gone ? 'NOT LISTED' : old.status;
    const newStatus = now.gone ? 'NOT LISTED' : now.status;
    if (oldStatus !== newStatus) changes.push({ ...base, fact: 'status', from: oldStatus, to: newStatus });
    const oldLicence = old.licence ? { status: old.licence.status || null, expires: old.licence.expires || old.valid_until || null } : null;
    const newLicence = now.licence ? { status: now.licence.status || null, expires: now.licence.expires || now.valid_until || null } : null;
    if (!same(oldLicence, newLicence) && oldStatus === newStatus) changes.push({ ...base, fact: 'licence', from: oldLicence, to: newLicence });
    for (const fact of ['bond', 'insurance']) {
      if (!same(pick(old[fact]), pick(now[fact]))) changes.push({ ...base, fact, from: pick(old[fact]), to: pick(now[fact]) });
    }
  }
  return changes;
}

async function quarantine(report, { reason, now }) {
  report.status = 'quarantined';
  report.reason = reason;
  const day = todayIso(now);
  const note = await download.keepNote({
    source: report.source,
    day,
    name: `${now.toISOString().replace(/[:.]/g, '-')}.json`,
    body: { source: report.source, at: now.toISOString(), reason, staged: report.staged, live_before: report.live_before, raw: report.raw },
  });
  if (note) report.quarantine_note = note;
  logger.error('publicRecords: read quarantined, nothing written', {
    source: report.source, reason, staged: report.staged, live_before: report.live_before,
  });
  try {
    const { sendAlert, SEVERITY } = require('../alertingService');
    await sendAlert({
      severity: SEVERITY.WARNING,
      title: `Public records: ${report.source} read quarantined`,
      message: `${reason}. The last good load stays live; nothing was overwritten.`,
      metadata: { source: report.source, staged: report.staged ?? 'n/a', live_before: report.live_before ?? 'n/a' },
      dedup_key: `public-records-quarantine-${report.source}-${day}`,
    });
  } catch (error) {
    logger.warn('publicRecords: alert not sent', { source: report.source, error: error.message });
  }
}

/** Fetches (or takes the operator's copy of) each file the reader needs; keeps the raw copy first. */
async function fetchFiles({ source, reader, scope, folder, given, now, report }) {
  const files = {};
  // A reader may need to look up its file's current name (NPPES names each month's file), so this may be a promise.
  const wanted = reader.files ? await reader.files(scope, { now, given }) : [];
  for (const file of wanted) {
    let local = given && given[file.role];
    let described;
    if (local) {
      described = await download.describeFile(local);
    } else if (file.url) {
      local = path.join(folder, file.name);
      const started = Date.now();
      described = await download.downloadToFile(file.url, local, { label: `${source} ${file.role}` });
      described.ms = Date.now() - started;
    } else if (file.fetch) {
      // The reader fetches it (a query API, page by page) into the file; kept and read like any download.
      local = path.join(folder, file.name);
      described = await file.fetch(local);
    } else {
      // A file only an operator can fetch (Florida's SFTP), or one the reader reads itself through an API.
      continue;
    }
    const key = await download.keepRawCopy({ source, day: todayIso(now), name: file.name, file: local, sha256: described.sha256 });
    report.raw.push({ role: file.role, bytes: described.bytes, sha256: described.sha256, kept: key });
    files[file.role] = local;
  }
  return files;
}

/**
 * Loads one source. Never throws: answers a report with status
 *   'loaded' | 'dry_run' | 'quarantined' (a short, cut or changed read; nothing written) | 'refused' (terms, scope)
 *   | 'unavailable' (no database) | 'failed' (a fetch or database error; nothing written past the failure)
 * @param {string} source
 * @param {object} [options]
 * @param {Record<string,string>} [options.files]  role → local path (the CLI's --file); skips the download
 * @param {boolean} [options.dryRun]   read and count only
 * @param {number}  [options.limit]    stop after this many records; never marks rows gone nor guards (local use)
 * @param {object}  [options.scope]    { states, activeOnly, types } over the environment's
 * @param {boolean} [options.allowDrop] load even under the drop guard (the CLI's --allow-drop, after a person looked)
 * @param {boolean} [options.allowUnverifiedTerms] the local CLI only: load a source whose terms aren't verified yet
 * @param {Date}    [options.now]
 */
async function loadSource(source, options = {}) {
  const now = options.now || new Date();
  const started = Date.now();
  const report = { source, status: 'failed', raw: [], at: now.toISOString() };
  let refused = config.refusal(source);
  // Only the local CLI passes allowUnverifiedTerms (its --allow-unverified-terms, for measuring and development on
  // this machine); the nightly job never does, so a source whose terms aren't verified never loads on a server.
  if (refused === 'terms not verified' && options.allowUnverifiedTerms) {
    logger.warn('publicRecords: loading a source whose terms are not verified (local only)', { source });
    refused = null;
  }
  const reader = readers()[source];
  if (refused || !reader) {
    report.status = 'refused';
    report.reason = refused || 'no reader for this source yet';
    logger.warn('publicRecords: source refused', { source, reason: report.reason });
    return report;
  }
  if (!db.available()) {
    report.status = 'unavailable';
    return report;
  }
  const scope = config.scopeFor(source, options.scope || {});
  report.scope = scope;
  if (!scope.inScope && !options.scope) {
    report.status = 'refused';
    report.reason = 'out of scope (PUBLIC_RECORDS_STATES)';
    return report;
  }
  const definition = config.getSource(source);
  const limit = Number(options.limit) > 0 ? Number(options.limit) : null;
  // A partial read (--limit) or a rolling source (reader.partial: only this month's renewals) is never guarded and
  // never marks a missing row gone: a row it doesn't hold isn't gone.
  const partial = Boolean(limit) || Boolean(reader.partial);
  const folder = await download.workFolder(source);
  try {
    const files = await fetchFiles({ source, reader, scope, folder, given: options.files, now, report });
    await db.withLoadClient(async (client) => {
      await client.query('DROP TABLE IF EXISTS pg_temp.pbr_stage');
      await client.query(`CREATE TEMP TABLE pbr_stage (${STAGE_COLUMNS})`);
      const stage = tableWriter(client, 'pbr_stage');
      let records = 0;
      const ctx = {
        source,
        scope,
        now,
        today: todayIso(now),
        limit,
        file: (role) => files[role] || null,
        csvRows,
        normalize,
        makeRecord,
        query: (text, values) => client.query(text, values),
        table: async (name, columns) => {
          await client.query(`DROP TABLE IF EXISTS pg_temp.${name}`);
          await client.query(`CREATE TEMP TABLE ${name} (${columns})`);
          return tableWriter(client, name);
        },
        /** Stages one record; answers false once the limit is reached (the reader stops reading). */
        async put(fields) {
          if (limit && records >= limit) return false;
          records += 1;
          await stage.add(makeRecord(fields));
          return true;
        },
        get full() { return Boolean(limit && records >= limit); },
        flush: () => stage.flush(),
      };
      await reader.stage(ctx);
      await stage.flush();
      report.rows_read = ctx.rowsRead ?? records;

      // A Pantopus home at the address makes the record home-like, whatever the source says (fail closed).
      await client.query(`
        UPDATE pg_temp.pbr_stage s SET is_home_like = true
         WHERE NOT s.is_home_like AND s.address_hash IS NOT NULL
           AND EXISTS (SELECT 1 FROM public."Home" h WHERE h.address_hash = s.address_hash)`);

      const national = definition.national;
      const states = national && Array.isArray(scope.states) ? scope.states : null;
      const counts = await client.query(`
        SELECT (SELECT count(*) FROM pg_temp.pbr_stage)::int AS staged,
               (SELECT count(*) FROM pg_temp.pbr_stage WHERE is_individual)::int AS individual,
               (SELECT count(*) FROM pg_temp.pbr_stage WHERE is_home_like)::int AS home_like,
               (SELECT count(*) FROM public."PublicBusinessRecord"
                 WHERE source = $1 AND gone_at IS NULL AND ($2::text[] IS NULL OR state = ANY($2)))::int AS live_before`,
      [source, states]);
      Object.assign(report, counts.rows[0]);

      if (!partial && report.live_before > 0 && report.staged < DROP_GUARD * report.live_before && !options.allowDrop) {
        throw new QuarantineError(`Read ${report.staged} rows, under 90% of the ${report.live_before} the last good load left live`);
      }
      if (!partial && report.staged === 0) throw new QuarantineError('Read no rows');
      if (options.dryRun) {
        report.status = 'dry_run';
        return;
      }

      const before = await linkedRows(client, source);
      const set = COLUMNS.map((column) => `${column} = EXCLUDED.${column}`).join(', ');
      const oldRow = COLUMNS.map((column) => `t.${column}`).join(', ');
      const newRow = COLUMNS.map((column) => `EXCLUDED.${column}`).join(', ');
      let last = '';
      report.inserted = 0;
      report.updated = 0;
      for (;;) {
        const { rows } = await client.query(`
          WITH chunk AS (
            SELECT * FROM pg_temp.pbr_stage WHERE source_id > $2 ORDER BY source_id LIMIT ${UPSERT_CHUNK}
          ), written AS (
            INSERT INTO public."PublicBusinessRecord" AS t (source, source_id, ${COLUMNS.join(', ')}, fetched_at, gone_at)
            SELECT $1, c.source_id, ${COLUMNS.map((column) => `c.${column}`).join(', ')}, $3::timestamptz, NULL FROM chunk c
            ON CONFLICT (source, source_id) DO UPDATE SET ${set}, fetched_at = EXCLUDED.fetched_at, gone_at = NULL
            WHERE (${oldRow}, t.gone_at IS NOT NULL) IS DISTINCT FROM (${newRow}, false)
            RETURNING (xmax = 0) AS inserted
          )
          SELECT (SELECT max(source_id) FROM chunk) AS last,
                 (SELECT count(*) FROM written WHERE inserted)::int AS inserted,
                 (SELECT count(*) FROM written WHERE NOT inserted)::int AS updated`,
        [source, last, now.toISOString()]);
        if (!rows[0].last) break;
        last = rows[0].last;
        report.inserted += rows[0].inserted;
        report.updated += rows[0].updated;
      }
      report.unchanged = report.staged - report.inserted - report.updated;

      if (!partial) {
        const gone = await client.query(`
          UPDATE public."PublicBusinessRecord" t SET gone_at = $2::timestamptz
           WHERE t.source = $1 AND t.gone_at IS NULL AND ($3::text[] IS NULL OR t.state = ANY($3))
             AND NOT EXISTS (SELECT 1 FROM pg_temp.pbr_stage s WHERE s.source_id = t.source_id)`,
        [source, now.toISOString(), states]);
        report.gone = gone.rowCount;
      } else {
        report.gone = 0;
      }

      const changes = linkedChanges(before, await linkedRows(client, source), { source, at: now.toISOString() });
      report.linked_changes = changes.length;
      report.changes = changes;
      report.status = 'loaded';
    });
  } catch (error) {
    if (error instanceof QuarantineError || error instanceof TruncatedFileError || error instanceof download.IncompleteDownloadError
      || /no longer has/.test(error.message)) {
      await quarantine(report, { reason: error.message, now });
    } else {
      report.status = 'failed';
      report.reason = error.message;
      logger.error('publicRecords: load failed', { source, error: error.message });
    }
  } finally {
    await fsp.rm(folder, { recursive: true, force: true }).catch(() => {});
  }
  report.ms = Date.now() - started;
  const { changes, ...counts } = report;
  logger.info('publicRecords: load', { ...counts, raw: report.raw.map(({ role, bytes, kept }) => ({ role, bytes, kept: Boolean(kept) })) });
  if (report.status !== 'dry_run') await state.recordRun(report, { limited: Boolean(limit) });
  return report;
}

module.exports = { loadSource, makeRecord, linkedChanges, QuarantineError, DROP_GUARD };
