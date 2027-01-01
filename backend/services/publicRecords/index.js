'use strict';

/**
 * Public records (fast business onboarding, Layer B): the reads other parts of the server use (contract §4.1).
 *
 * The privacy firewall (plan rule 2, contract rule 4): every query here names its columns, and `private_people` is
 * read in one place only, principalNamesMatch, which answers a boolean. Individual-name records are found only by an
 * exact number or phone; a home-like, PO box or individual record never shows its street; registry phones leave only
 * as a hint ('(360) •••-•142'), except to server code through getRecord.
 *
 * Nothing here throws because the records are unavailable (no DATABASE_URL, a failed read): it answers [] or null and
 * logs once a minute.
 */

const logger = require('../../utils/logger');
const config = require('../../config/publicRecordSources');
const db = require('./db');
const state = require('./state');
const { nameFolded, normalizePhone, isPoBox } = require('./normalize');

const CANDIDATE_COLUMNS = `id, source, source_id, kind, name, address, address_hash, city, state, zipcode, phone_e164, website_domain, status,
  valid_from::text AS valid_from, valid_until::text AS valid_until, is_individual, is_home_like, identifiers,
  facts->'licence'->>'since' AS licence_since, facts->'licence'->>'type' AS licence_type,
  facts->'licence'->'specialties'->>0 AS licence_specialty, facts->'health'->>'credential' AS health_credential,
  facts->'trade'->>'kind' AS trade_kind, facts->'trade'->>'facility' AS trade_facility,
  facts->'registration'->>'entity_type' AS entity_type, fetched_at, business_user_id`;
const SERVER_COLUMNS = `id, source, source_id, kind, name, name_folded, address, city, state, zipcode, address_hash,
  phone_e164, website_domain, status, status_at::text AS status_at, valid_from::text AS valid_from,
  valid_until::text AS valid_until, is_individual, is_home_like, identifiers, facts, source_updated_at, fetched_at,
  gone_at, business_user_id, linked_at, link_method`;

const PUBLIC_IDENTIFIERS = ['licence', 'ubi', 'ein', 'npi', 'usdot'];
// Each has its own partial index (the foundation migration; state_entity_id, a registry's own number, by
// 20261203011500). One unindexed key would turn the whole lookup into a table scan.
const NUMBER_KEYS = ['licence', 'ubi', 'ein', 'npi', 'usdot', 'state_entity_id'];
const MAX_LIMIT = 25;

let lastWarned = 0;
function unavailable(what, error) {
  if (Date.now() - lastWarned > 60 * 1000) {
    lastWarned = Date.now();
    logger.warn('publicRecords: read failed', { read: what, error: error ? error.message : 'unavailable', errorCode: error?.code || null });
  }
}

/** 'Washington L&I', 'Oregon CCB', 'IRS exempt organizations', 'NPPES (CMS)', 'FMCSA', … */
function sourceLabel(source) {
  return config.SOURCES[source]?.label || 'Public record';
}

/** '(360) •••-•142' from '+13605550142'. */
function phoneHint(e164) {
  const digits = String(e164 || '').replace(/\D/g, '').slice(-10);
  if (digits.length !== 10) return null;
  return `(${digits.slice(0, 3)}) •••-•${digits.slice(7)}`;
}

// A state's time zone (the most-used one where a state has two), for "checked on" days: a load at 4:40 PM Pacific is
// checked that day in Washington, not the next UTC day. Unknown: Pacific, as the server's other day words.
const STATE_ZONE = (() => {
  const zones = {
    'America/Los_Angeles': 'WA OR CA NV',
    'America/Phoenix': 'AZ',
    'America/Denver': 'MT WY CO NM UT ID',
    'America/Chicago': 'TX OK KS NE SD ND MN IA MO AR LA MS AL WI IL TN',
    'America/New_York': 'ME NH VT MA RI CT NY NJ PA DE MD DC VA WV NC SC GA FL OH MI IN KY',
    'America/Anchorage': 'AK',
    'Pacific/Honolulu': 'HI',
    'America/Puerto_Rico': 'PR VI',
  };
  const map = {};
  for (const [zone, states] of Object.entries(zones)) for (const st of states.split(' ')) map[st] = zone;
  return map;
})();
const dayFormats = new Map();
function dayOf(value, st) {
  if (!value) return null;
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return null;
  const zone = STATE_ZONE[String(st || '').toUpperCase()] || 'America/Los_Angeles';
  if (!dayFormats.has(zone)) dayFormats.set(zone, new Intl.DateTimeFormat('en-CA', { timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit' }));
  return dayFormats.get(zone).format(date);
}
const yearOf = (value) => (value && /^\d{4}/.test(value) ? Number(String(value).slice(0, 4)) : null);

/**
 * The day to judge lines by: a caller's 'YYYY-MM-DD' as given, a caller's Date (or time) as that day in the record's
 * state, else today there.
 */
function dayToJudge(today, st) {
  if (typeof today === 'string' && /^\d{4}-\d{2}-\d{2}/.test(today)) return today.slice(0, 10);
  if (today instanceof Date || typeof today === 'number') return dayOf(today, st) || dayOf(new Date(), st);
  return dayOf(new Date(), st);
}

/** The day the record was last checked against its source, in its state's time zone. */
function checkedOn(row, times) {
  return dayOf(times[row.source] || row.fetched_at, row.state);
}

/** The street a client may see: none for a home-like, individual or PO box record. */
function publicStreet(row) {
  if (row.is_home_like || row.is_individual || !row.address || isPoBox(row.address)) return null;
  return row.address;
}

const ACRONYMS = /\b(hvac\/r|hvac|llc|llp|lllp|lp|cpa|ems|rn|lpn|arnp|dds|md|do)\b/g;
/** 'PAINTING/WALLCOVERING' or 'Floor Covering and Counter Tops' → 'Painting/wallcovering', 'Floor covering and counter tops'. */
function sentenceCase(text) {
  const value = String(text || '').replace(/\s+/g, ' ').trim().toLowerCase();
  if (!value) return null;
  const restored = value.replace(ACRONYMS, (word) => word.toUpperCase());
  return restored.charAt(0).toUpperCase() + restored.slice(1);
}

/**
 * A few public words for what the record is (S5's K1/K2): the contractor's trade, the credential, the facility,
 * "Nonprofit", "Motor carrier", the entity type. From the record's own facts; null when they say nothing.
 */
function categoryOf(row) {
  switch (row.kind) {
    case 'contractor_licence': {
      const type = String(row.licence_type || '');
      const specialty = String(row.licence_specialty || '');
      if (/^construction contractor$/i.test(type)) {
        return !specialty || /^general$/i.test(specialty) ? 'General contractor' : sentenceCase(specialty);
      }
      // Oregon's endorsements: "Residential General Contractor", "Commercial Specialty Contractor Level 2".
      return sentenceCase(type.replace(/\b(residential|commercial)\b/ig, '').replace(/\blevel\s*\d+\b/ig, '')) || null;
    }
    case 'health_credential':
      return row.health_credential
        ? sentenceCase(String(row.health_credential).replace(/\s+(license|licence|registration|certification|certificate|permit)$/i, ''))
        : 'Health care provider';
    case 'childcare_licence':
      return sentenceCase(row.trade_facility) || 'Child care';
    case 'liquor_licence':
      return row.trade_kind === 'cannabis' ? 'Cannabis license' : 'Liquor license';
    case 'nonprofit':
      return 'Nonprofit';
    case 'carrier':
      return 'Motor carrier';
    case 'registration':
      return row.entity_type || 'Business registration';
    default:
      return null;
  }
}

function toCandidate(row, days) {
  const identifiers = row.identifiers || {};
  const shown = {};
  for (const key of PUBLIC_IDENTIFIERS) if (identifiers[key]) shown[key] = identifiers[key];
  return {
    id: row.id,
    source: row.source,
    source_label: sourceLabel(row.source),
    kind: row.kind,
    category: categoryOf(row),
    name: row.name,
    city: row.city,
    state: row.state,
    zipcode: row.zipcode,
    street: publicStreet(row),
    licence: identifiers.licence || null,
    identifiers_public: shown,
    status: row.status,
    since: yearOf(row.licence_since || row.valid_from),
    valid_until: row.valid_until,
    phone_hint: phoneHint(row.phone_e164),
    has_phone: Boolean(row.phone_e164),
    website_domain: row.website_domain,
    checked_on: checkedOn(row, days),
    claimed: Boolean(row.business_user_id),
    claimed_business_user_id: row.business_user_id || null,
    is_individual: row.is_individual,
    is_home_like: row.is_home_like,
  };
}

function toServerRecord(row, days) {
  return { ...row, source_label: sourceLabel(row.source), checked_on: checkedOn(row, days) };
}

/**
 * What a typed `q` may be: a phone, business numbers, and/or a name. "LACAMGC123AB" is a licence; "603320569" may be a
 * UBI, an EIN or a licence; "(360) 555-0142" a phone; "Lacamas Gutter" a name.
 */
function readQuery(q) {
  const text = String(q || '').trim();
  const out = { numbers: [], phone: null, name: null };
  if (!text) return out;
  const compact = text.replace(/[\s().-]/g, '');
  const phone = /^\+?1?\d{10}$/.test(compact) ? normalizePhone(compact) : null;
  if (phone) out.phone = phone;
  if (/^[A-Za-z0-9*]+$/.test(compact) && /\d/.test(compact) && compact.length >= 2 && compact.length <= 20) {
    out.numbers.push(compact.toUpperCase());
    if (/^\d{2}-?\d{7}$/.test(text.replace(/\s/g, ''))) out.numbers.push(text.replace(/\D/g, ''));
  }
  const letters = (text.match(/\p{L}/gu) || []).length;
  // A name has letters, and isn't a bare licence number (letters and digits with no space).
  if (letters >= 2 && !(out.numbers.length && !/\s/.test(text))) out.name = text;
  return out;
}

async function exactRows({ numbers, phone, keys }) {
  const clauses = [];
  const values = [];
  if (numbers.length) {
    values.push(numbers);
    const at = values.length;
    // `identifiers ? key` lets each key's partial index serve the lookup (without it: a scan of the table).
    for (const key of keys) clauses.push(`(identifiers ? '${key}' AND (identifiers->>'${key}') = ANY($${at}::text[]))`);
  }
  if (phone) {
    values.push(phone);
    clauses.push(`phone_e164 = $${values.length}`);
  }
  if (!clauses.length) return [];
  return db.read('exact', `
    SELECT ${CANDIDATE_COLUMNS}, true AS exact
      FROM public."PublicBusinessRecord"
     WHERE gone_at IS NULL AND (${clauses.join(' OR ')})
     LIMIT 50`, values);
}

// Measured locally on 277k rows (2026-12-02): a name's words as a substring through the trigram index, 8-12 ms; one
// very common word ("construction", 30,000 names), 65-190 ms. Past SUBSTRING_MS the search takes the first matches a
// plain scan meets instead (a LIKE per row is cheap, and the scan stops once it has them). Close-but-not-contained
// names (a misspelling, words in another order) come from trigram word similarity, which costs more: it runs only when
// the substring pass found too few, and gives up after CLOSE_MS.
const SUBSTRING_MS = 100;
const CLOSE_MS = 150;
const CAPPED_ROWS = 400;
const ACTIVE = "('ACTIVE', 'Unconditional exemption')";

async function timeBoxed(name, ms, text, values) {
  try {
    return await db.readTransaction(name, async (client) => {
      await client.query(`SET LOCAL statement_timeout = ${ms}`);
      return (await client.query(text, values)).rows;
    });
  } catch (error) {
    if (error.code === '57014') return null;
    throw error;
  }
}

/**
 * Names holding the typed words (after the tie rule's fold), the asked state first, then the asked city, the exact
 * name, a name starting with the words, the shortest name, active before not; then, if those are too few, names that
 * read close to the words.
 */
async function nameRows({ name, state: st, city, limit }) {
  const folded = nameFolded(name);
  if (folded.replace(/\s/g, '').length < 3) return [];
  const escaped = folded.replace(/[\\%_]/g, (c) => `\\${c}`);
  const want = Math.max(limit * 2, 16);
  const values = [folded, `%${escaped}%`, st || null, `${escaped}%`, want, city ? String(city).trim().toUpperCase() : null];
  const order = `ORDER BY (state = $3) DESC NULLS LAST, (upper(city) = $6) DESC NULLS LAST, (name_folded = $1) DESC,
                          (name_folded LIKE $4) DESC, length(name_folded), (status IN ${ACTIVE}) DESC, name`;
  const contains = `
    SELECT ${CANDIDATE_COLUMNS}, name_folded, false AS exact
      FROM public."PublicBusinessRecord"
     WHERE NOT is_individual AND gone_at IS NULL AND name_folded LIKE $2`;
  let rows = await timeBoxed('name', SUBSTRING_MS, `${contains} ${order} LIMIT $5`, values);
  if (!rows) {
    rows = await db.readTransaction('name_capped', async (client) => {
      await client.query('SET LOCAL enable_bitmapscan = off');
      await client.query('SET LOCAL max_parallel_workers_per_gather = 0');
      return (await client.query(`SELECT * FROM (${contains} LIMIT ${CAPPED_ROWS}) c ${order} LIMIT $5`, values)).rows;
    });
  }
  // Enough, or the name itself was found (a name starting with the words): the close names would only trail it.
  if (rows.length >= limit || rows.some((row) => row.name_folded.startsWith(folded))) return rows;
  const close = await timeBoxed('name_close', CLOSE_MS, `
    SELECT ${CANDIDATE_COLUMNS}, name_folded, false AS exact
      FROM public."PublicBusinessRecord"
     WHERE NOT is_individual AND gone_at IS NULL AND $1 <% name_folded AND name_folded NOT LIKE $2
     ORDER BY (state = $3) DESC NULLS LAST, (upper(city) = $5) DESC NULLS LAST, word_similarity($1, name_folded) DESC,
              (status IN ${ACTIVE}) DESC, name
     LIMIT $4`, [values[0], values[1], values[2], values[4], values[5]]);
  return close ? [...rows, ...close] : rows;
}

/**
 * Up to `limit` RecordCandidates (contract §4.1): exact business numbers and phone first (individual rows included),
 * then names (individual rows never), the asked state before others, then the closest name. Gone rows never.
 * `city` (optional, beyond contract §4.1) ranks names in that city first: many chapters of one nonprofit share a name.
 * `q` may be a name, a phone or a bare business number: searchRecords tells which itself (readQuery), so callers pass
 * it as typed. `serverFields: true` adds `_server: { phone_e164, address, zipcode, address_hash }` to each candidate for
 * server code that ties records to listings (businessTieRule.tie); the caller strips `_server` before answering.
 * @param {{ q?, state?, city?, phone?, licence?, ubi?, ein?, npi?, usdot?, limit?, serverFields? }} query
 */
async function searchRecords({ q, state: st, city, phone, licence, ubi, ein, npi, usdot, limit = 8, serverFields = false } = {}) {
  if (!db.available()) return [];
  const max = Math.min(Math.max(Number(limit) || 8, 1), MAX_LIMIT);
  const read = readQuery(q);
  const numbers = new Set(read.numbers);
  for (const value of [licence, ubi, ein, npi, usdot]) {
    const text = String(value || '').replace(/[\s-]/g, '').toUpperCase();
    if (text) numbers.add(text);
  }
  const e164 = normalizePhone(phone) || read.phone;
  const wantedState = st ? String(st).trim().toUpperCase().slice(0, 2) : null;
  try {
    const [exact, named, days] = await Promise.all([
      exactRows({ numbers: [...numbers], phone: e164, keys: NUMBER_KEYS }),
      read.name ? nameRows({ name: read.name, state: wantedState, city, limit: max }) : [],
      state.lastGoodTimes(),
    ]);
    exact.sort((a, b) => Number(b.state === wantedState) - Number(a.state === wantedState)
      || Number(b.status === 'ACTIVE') - Number(a.status === 'ACTIVE'));
    const seen = new Set();
    const out = [];
    for (const row of [...exact, ...named]) {
      if (seen.has(row.id)) continue;
      seen.add(row.id);
      const candidate = toCandidate(row, days);
      if (serverFields) {
        candidate._server = {
          phone_e164: row.phone_e164,
          address: row.address,
          zipcode: row.zipcode,
          address_hash: row.address_hash,
          source_id: row.source_id,
          identifiers: row.identifiers || {},
        };
      }
      out.push(candidate);
      if (out.length >= max) break;
    }
    return out;
  } catch (error) {
    unavailable('searchRecords', error);
    // The caller (businessClaim/sources.call) says the records couldn't be read: an outage is never "no match".
    throw error;
  }
}

// Policy dates in WA L&I are local calendar days. Reject impossible dates as
// well as timestamps: normalizing February 30 into March would extend a policy.
function policyDay(day) {
  if (typeof day !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(day)) return false;
  const date = new Date(day);
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === day;
}

/**
 * Internal insurance check for a paid Washington visit. The public trust
 * lines also use related records and catalog copies. Only the business's own
 * linked policy counts here. Trade, identity and service checks stay separate.
 */
async function insuranceForDay(businessUserId, serviceDate) {
  const today = dayOf(new Date(), 'WA');
  if (typeof businessUserId !== 'string' || !/^[0-9a-f-]{36}$/i.test(businessUserId)
      || !policyDay(serviceDate) || serviceDate < today || !db.available()) return false;
  const source = 'wa_lni_contractor';
  try {
    // Unchanged rows retain their original fetched_at. A successful nightly
    // load checks those rows too, while a partial import cannot refresh them.
    const confirmedAt = await state.lastConfirmedAt(source);
    const age = Date.now() - Date.parse(confirmedAt);
    if (!(age >= 0 && age < config.STOPPED_AFTER_DAYS * 86400000)) return false;
    const rows = await db.read('insurance_for_day', `
      SELECT facts->'insurance'->>'status' AS status,
             facts->'insurance'->>'effective' AS effective,
             facts->'insurance'->>'expires' AS expires,
             facts->'insurance'->>'cancelled' AS cancelled
        FROM public."PublicBusinessRecord"
       WHERE business_user_id = $1 AND source = $2 AND kind = 'contractor_licence'
         AND linked_at IS NOT NULL AND link_method IS NOT NULL AND gone_at IS NULL
         AND fetched_at <= $3::timestamptz AND NOT (facts->'insurance' ? 'impaired')`, [businessUserId, source, confirmedAt]);
    // The WA loader counts the expiry day itself, but not the cancellation day.
    return rows.some(({ status, effective, expires, cancelled }) =>
      status === 'current' && policyDay(effective) && effective <= today
      && policyDay(expires) && expires >= serviceDate
      && (cancelled === null || (policyDay(cancelled) && cancelled > serviceDate)));
  } catch (error) {
    unavailable('insuranceForDay', error);
    return false;
  }
}

/** One record for server code: phone and street included, private_people never. Null when unknown. */
async function getRecord(id) {
  if (!db.available() || !/^[0-9a-f-]{36}$/i.test(String(id || ''))) return null;
  try {
    const [rows, days] = await Promise.all([
      db.read('get', `SELECT ${SERVER_COLUMNS} FROM public."PublicBusinessRecord" WHERE id = $1`, [id]),
      state.lastGoodTimes(),
    ]);
    return rows[0] ? toServerRecord(rows[0], days) : null;
  } catch (error) {
    unavailable('getRecord', error);
    return null;
  }
}

/** Every other live record holding the same state business number (UBI) or EIN: one company, several licences. */
async function recordsSharingBusinessNumber(record) {
  if (!record || !db.available()) return [];
  const identifiers = record.identifiers || record.identifiers_public || {};
  const ubi = identifiers.ubi || null;
  const ein = identifiers.ein || null;
  if (!ubi && !ein) return [];
  try {
    const [rows, days] = await Promise.all([
      db.read('sharing', `
        SELECT ${CANDIDATE_COLUMNS}
          FROM public."PublicBusinessRecord"
         WHERE gone_at IS NULL AND id <> $3::uuid
           AND ((identifiers ? 'ubi' AND identifiers->>'ubi' = $1) OR (identifiers ? 'ein' AND identifiers->>'ein' = $2))
         ORDER BY (status = 'ACTIVE') DESC, valid_until DESC NULLS LAST
         LIMIT 20`, [ubi, ein, record.id || '00000000-0000-0000-0000-000000000000']),
      state.lastGoodTimes(),
    ]);
    return rows.map((row) => toCandidate(row, days));
  } catch (error) {
    unavailable('recordsSharingBusinessNumber', error);
    return [];
  }
}

const personWords = (name) => String(name || '')
  .normalize('NFKD').replace(/\p{M}+/gu, '').toLowerCase()
  .replace(/[^a-z\s'-]/g, ' ').replace(/['-]/g, '')
  .split(/\s+/)
  .filter((word) => word.length > 1 && !['jr', 'sr', 'ii', 'iii', 'iv', 'mr', 'mrs', 'ms', 'dr'].includes(word));

/** Does one name read as the other? Every word of the shorter (two or more words) in the longer, in any order. */
function samePerson(a, b) {
  const wordsA = personWords(a);
  const wordsB = personWords(b);
  if (wordsA.length < 2 || wordsB.length < 2) return false;
  const [fewer, more] = wordsA.length <= wordsB.length ? [wordsA, wordsB] : [wordsB, wordsA];
  const pool = new Set(more);
  return fewer.every((word) => pool.has(word));
}

/**
 * Is `personName` one of the owners or principals the source lists on this record? The only read of private_people,
 * and it answers only true or false (a reviewer's check, the claim check).
 */
async function principalNamesMatch(recordId, personName) {
  if (!db.available() || !personName || !/^[0-9a-f-]{36}$/i.test(String(recordId || ''))) return false;
  try {
    const rows = await db.read('principals', 'SELECT private_people FROM public."PublicBusinessRecord" WHERE id = $1', [recordId]);
    const people = Array.isArray(rows[0]?.private_people) ? rows[0].private_people : [];
    return people.some((person) => samePerson(person && person.name, personName));
  } catch (error) {
    unavailable('principalNamesMatch', error);
    return false;
  }
}

/** The IRS exempt-organization record for an EIN, or null. */
async function nonprofitByEin(ein) {
  const digits = String(ein || '').replace(/\D/g, '');
  if (digits.length !== 9 || !db.available()) return null;
  try {
    const [rows, days] = await Promise.all([
      db.read('nonprofit', `
        SELECT ${SERVER_COLUMNS} FROM public."PublicBusinessRecord"
         WHERE source = 'irs_eo_bmf' AND identifiers ? 'ein' AND identifiers->>'ein' = $1 AND gone_at IS NULL
         LIMIT 1`, [digits]),
      state.lastGoodTimes(),
    ]);
    return rows[0] ? toServerRecord(rows[0], days) : null;
  } catch (error) {
    unavailable('nonprofitByEin', error);
    return null;
  }
}

// ── Trust lines (plan §5, contract §4.1) ────────────────────────────────────────────────────────────────────────────

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const monthYear = (iso) => (iso ? `${MONTHS[Number(iso.slice(5, 7)) - 1]} ${iso.slice(0, 4)}` : null);
const longDate = (iso) => (iso ? `${MONTHS[Number(iso.slice(5, 7)) - 1]} ${Number(iso.slice(8, 10))}, ${iso.slice(0, 4)}` : null);
const dollars = (amount) => (Number.isFinite(amount) ? `$${Math.round(amount / 100).toLocaleString('en-US')}` : null);
const addDays = (iso, days) => new Date(Date.parse(`${iso}T00:00:00Z`) + days * 86400000).toISOString().slice(0, 10);
const endsSoon = (iso, today) => Boolean(iso) && iso >= today && iso <= addDays(today, 30);
const ended = (iso, today) => Boolean(iso) && iso < today;

const LICENCE_WORDS = {
  wa_lni_contractor: 'Washington contractor license',
  or_ccb: 'Oregon contractor license',
  wa_doh_health: 'Washington health credential',
  wa_del_childcare: 'Washington childcare license',
  wa_lcb_liquor: 'Washington liquor license',
  or_olcc_liquor: 'Oregon liquor license',
  co_liquor: 'Colorado liquor license',
  tx_mixed_bev: 'Texas mixed beverage permit',
};

const GOOD_STATUS = /^(active|open|current|licensed|issued|unconditional exemption|in good standing|good standing)$/i;
const BAD_STATUS = /(suspend|revok|expired|cancel|inactive|closed|denied|surrender|dissolv|delinquent|out of business|passed away)/i;

const titleCase = (text) => String(text || '').toLowerCase().replace(/\b([a-z])/g, (letter) => letter.toUpperCase());

/**
 * The lines one record gives, each { kind, text, state, source_label, checked_on, record_id }. record_id (the record the
 * line comes from) is for server code: the business file keys an owner's answer by kind + record_id, and the public
 * mappings leave it out.
 */
function recordLines(row, today, checked) {
  const lines = [];
  const facts = row.facts || {};
  const label = sourceLabel(row.source);
  const add = (kind, text, lineState) => lines.push({ kind, text, state: lineState, source_label: label, checked_on: checked, record_id: row.id });
  const status = row.status || facts.licence?.status || null;
  const until = facts.licence?.expires || row.valid_until || null;

  if (row.kind === 'contractor_licence' || ['health_credential', 'childcare_licence', 'liquor_licence'].includes(row.kind)) {
    const number = row.identifiers?.licence || row.identifiers?.npi || row.source_id;
    if (row.source === 'nppes') {
      // An NPI is a registration, not a licence (CMS's own warning): shown as one, never as bad news.
      const taxonomy = (facts.health?.taxonomies || []).find((t) => t.primary) || (facts.health?.taxonomies || [])[0];
      add('health_credential', `Registered health provider · NPI ${number}${taxonomy?.label ? ` · ${taxonomy.label}` : ''}`, 'good');
    } else {
      const words = LICENCE_WORDS[row.source] || `${label} license`;
      const since = yearOf(facts.licence?.since || row.valid_from);
      const kind = row.kind === 'contractor_licence' ? 'licence' : row.kind;
      if (BAD_STATUS.test(status || '') || ended(until, today)) {
        add(kind, `${words} ${number} · ${titleCase(status || 'Expired')}${until && ended(until, today) ? ` since ${longDate(until)}` : ''}`, 'bad');
      } else if (endsSoon(until, today)) {
        add(kind, `${words} ${number} · Active, renews by ${longDate(until)}`, 'warn');
      } else if (GOOD_STATUS.test(status || '') || !status) {
        add(kind, `${words} ${number} · Active${since ? ` since ${since}` : ''}`, 'good');
      }
    }
  }

  for (const [kind, word] of [['bond', 'Bond'], ['insurance', 'Insurance']]) {
    const fact = facts[kind];
    if (!fact) continue;
    const amount = dollars(fact.amount_cents);
    if (['cancelled', 'impaired', 'expired'].includes(fact.status) || ended(fact.expires, today)) {
      const when = fact.cancelled || fact.impaired || fact.expires;
      add(kind, `${word} ${fact.status === 'impaired' ? 'impaired' : fact.status === 'cancelled' ? 'cancelled' : 'ended'}${when ? ` ${longDate(when)}` : ''}`, 'bad');
    } else if (endsSoon(fact.expires, today)) {
      add(kind, `${word} ends ${longDate(fact.expires)}${amount ? ` · ${amount}` : ''}`, 'warn');
    } else if (kind === 'bond') {
      add(kind, `Bond current${amount ? ` · ${amount}` : ''}`, 'good');
    } else {
      add(kind, `Insurance current${fact.expires ? ` through ${monthYear(fact.expires)}` : ''}${amount ? ` · ${amount}` : ''}`, 'good');
    }
  }

  if (row.kind === 'nonprofit') {
    const np = facts.nonprofit || {};
    const section = np.subsection ? `501(c)(${Number(np.subsection)})` : 'tax-exempt';
    const since = np.ruling ? np.ruling.slice(0, 4) : null;
    add('nonprofit', `IRS ${section} nonprofit${since ? ` since ${since}` : ''}`, /conditional/i.test(row.status || '') && !/unconditional/i.test(row.status || '') ? 'warn' : 'good');
  }

  if (row.kind === 'carrier') {
    const carrier = facts.carrier || {};
    const rating = carrier.safety_rating || null;
    const text = `USDOT ${row.identifiers?.usdot || row.source_id}${carrier.authority ? ` · ${titleCase(carrier.authority)}` : ''}${rating ? ` · Safety rating ${rating}` : ''}`;
    add('carrier', text, /unsatisfactory/i.test(rating || '') || BAD_STATUS.test(row.status || '') ? 'bad' : /conditional/i.test(rating || '') ? 'warn' : 'good');
  }

  if (row.kind === 'registration') {
    const reg = facts.registration || {};
    const formed = yearOf(reg.formed || row.valid_from);
    const standing = reg.standing || row.status;
    const where = reg.jurisdiction || row.state;
    const text = `${where ? `${where} ` : ''}${reg.entity_type ? `${reg.entity_type} ` : ''}registration · ${titleCase(standing || 'Active')}${formed ? ` since ${formed}` : ''}`;
    add('registration', text, BAD_STATUS.test(standing || '') ? 'bad' : 'good');
  }

  if (facts.inspection?.last_date) {
    const insp = facts.inspection;
    const summary = insp.result || (insp.score ? `Score ${insp.score}` : 'Inspected');
    const warn = /fail|unsatisfactory|closed/i.test(String(insp.result || ''));
    add('inspection', `Food safety inspection · ${summary} (${longDate(insp.last_date)})`, warn ? 'warn' : 'good');
  }
  return lines;
}

/**
 * The public trust lines of a business (contract §4.1, plan rule 3): from the records a proof linked to it
 * (business_user_id), plus live records sharing one of those records' exact UBI or EIN. `warn` = ends within 30
 * days; `bad` only from a linked record itself (a sibling record's bad news is left out). Null with nothing linked.
 * @returns {{ trust_lines, trust_source, trust_checked_on } | null}
 */
async function trustLinesFor(businessUserId, { today } = {}) {
  if (!businessUserId || !db.available()) return null;
  try {
    const [linked, days] = await Promise.all([
      db.read('trust_linked', `
        SELECT ${SERVER_COLUMNS} FROM public."PublicBusinessRecord"
         WHERE business_user_id = $1 AND gone_at IS NULL
         ORDER BY linked_at ASC NULLS LAST, id`, [businessUserId]),
      state.lastGoodTimes(),
    ]);
    if (!linked.length) return null;
    // Today in the business's own state, so a line doesn't turn the evening before it should.
    const day = dayToJudge(today, linked[0].state);
    const ubis = [...new Set(linked.map((row) => row.identifiers?.ubi).filter(Boolean))];
    const eins = [...new Set(linked.map((row) => row.identifiers?.ein).filter(Boolean))];
    const siblings = ubis.length || eins.length
      ? await db.read('trust_siblings', `
          SELECT ${SERVER_COLUMNS} FROM public."PublicBusinessRecord"
           WHERE gone_at IS NULL AND NOT (id = ANY($3::uuid[]))
             AND ((identifiers ? 'ubi' AND (identifiers->>'ubi') = ANY($1::text[]))
               OR (identifiers ? 'ein' AND (identifiers->>'ein') = ANY($2::text[])))
           ORDER BY source, source_id
           LIMIT 10`, [ubis, eins, linked.map((row) => row.id)])
      : [];
    const lines = [];
    const seen = new Set();
    for (const [row, own] of [...linked.map((row) => [row, true]), ...siblings.map((row) => [row, false])]) {
      for (const line of recordLines(row, day, checkedOn(row, days))) {
        if (!own && line.state === 'bad') continue;
        const key = `${line.kind}|${line.record_id}`;
        if (seen.has(key)) continue;
        seen.add(key);
        lines.push(line);
      }
    }
    if (!lines.length) return null;
    const primary = linked[0];
    return { trust_lines: lines, trust_source: sourceLabel(primary.source), trust_checked_on: checkedOn(primary, days) };
  } catch (error) {
    unavailable('trustLinesFor', error);
    return null;
  }
}

/**
 * The official lines one record gives by itself, linked or not (the claim's "Is this you?" preview): the same text and
 * states as trustLinesFor, from that record only, with its source and checked date. `bad` lines are that official
 * record's own facts, tied by the record itself, never by a name. Takes a record from getRecord, or its id.
 * @returns {{ trust_lines, trust_source, trust_checked_on } | null}
 */
async function trustLinesForRecord(recordOrId, { today } = {}) {
  const record = typeof recordOrId === 'string' ? await getRecord(recordOrId) : recordOrId;
  if (!record || record.gone_at) return null;
  try {
    const days = await state.lastGoodTimes();
    const checked = record.checked_on || checkedOn(record, days);
    const lines = recordLines(record, dayToJudge(today, record.state), checked);
    return lines.length ? { trust_lines: lines, trust_source: sourceLabel(record.source), trust_checked_on: checked } : null;
  } catch (error) {
    unavailable('trustLinesForRecord', error);
    return null;
  }
}

module.exports = {
  searchRecords,
  getRecord,
  recordsSharingBusinessNumber,
  principalNamesMatch,
  trustLinesFor,
  trustLinesForRecord,
  insuranceForDay,
  nonprofitByEin,
  sourceLabel,
  phoneHint,
};
