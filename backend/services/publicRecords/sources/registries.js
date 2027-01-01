'use strict';

/**
 * Free state business registries (plan Layer B, wave 2): Oregon, New York, Colorado, Connecticut and Florida. Each is
 * one state's own file, loaded only while that state is in scope (PUBLIC_RECORDS_STATES; Oregon by default, the
 * others off). Every record is a `registration` keyed by the state's own entity number (identifiers.state_entity_id),
 * with facts.registration { entity_type, formed, standing, jurisdiction }.
 *
 * The address kept is the entity's principal place of business (Oregon falls back to its mailing address); a
 * registered agent's or a process server's address is never used as the business's. Person names (agents, officers,
 * CEOs, authorized representatives) go to private_people only. Registrations without a sign of a commercial premises
 * are home-like (normalize.homeLike), so their street never shows.
 *
 *   or_sos   data.oregon.gov tckn-sxa6, active businesses, one row per associated name (2-4 per registry), folded in SQL
 *   ny_dos   data.ny.gov n9v6-gdp6, active corporations, one row each
 *   co_sos   data.colorado.gov 4ykn-tg5h, every entity ever; active only unless the scope keeps all rows
 *   ct_sos   data.ct.gov n7gp-d28j, business master; active only unless the scope keeps all rows; demographic and email
 *            columns are never read
 *   fl_sunbiz Florida's quarterly corporate data file (fixed width, 1440 characters a record, layout as published on
 *            dos.fl.gov "Corporate Data File"). Fetched over the Division's public SFTP login when FL_SUNBIZ_SFTP_USER and
 *            FL_SUNBIZ_SFTP_PASSWORD hold it (dos.fl.gov publishes both); without them, read from an operator's download
 *            (--file quarterly=<zip or txt>)
 */

const fs = require('node:fs');
const readline = require('node:readline');
const config = require('../../../config/publicRecordSources');
const { entries, entryStream } = require('../zip');
const { sftpToFile } = require('../sftp');

const titleCase = (text) => String(text || '').toLowerCase().replace(/\b([a-z])/g, (letter) => letter.toUpperCase()).replace(/\bLlc\b/g, 'LLC');

/** A short, plain name for an entity type, from any state's wording. */
function entityKind(text) {
  const value = String(text || '').toUpperCase();
  if (!value) return null;
  if (/LIMITED LIABILITY LIMITED PARTNERSHIP|\bLLLP\b/.test(value)) return 'LLLP';
  if (/LIMITED LIABILITY PARTNERSHIP|\bLLP\b/.test(value)) return 'LLP';
  if (/LIMITED LIABILITY COMPANY|\bLLC\b/.test(value)) return 'LLC';
  if (/LIMITED PARTNERSHIP/.test(value)) return 'Limited partnership';
  if (/PROFESSIONAL (SERVICE )?CORPORATION/.test(value)) return 'Professional corporation';
  if (/NON-?PROFIT|NOT-FOR-PROFIT|NON-STOCK/.test(value)) return 'Nonprofit corporation';
  if (/ASSUMED BUSINESS NAME/.test(value)) return 'Assumed business name';
  if (/COOPERATIVE/.test(value)) return 'Cooperative';
  if (/GENERAL PARTNERSHIP/.test(value)) return 'General partnership';
  if (/BUSINESS CORPORATION|PROFIT CORPORATION|\bSTOCK\b|^CORPORATION$/.test(value)) return 'Corporation';
  return titleCase(value);
}



// Colorado's entity type codes.
const CO_TYPES = {
  DLLC: 'LLC', FLLC: 'LLC', DPC: 'Corporation', FPC: 'Corporation', DNC: 'Nonprofit corporation', FNC: 'Nonprofit corporation',
  DLP: 'Limited partnership', FLP: 'Limited partnership', DLLP: 'LLP', FLLP: 'LLP', DLLLP: 'LLLP', FLLLP: 'LLLP', GP: 'General partnership',
};
// Colorado entities that still exist (every other status: dissolved, withdrawn, revoked, merged, converted).
const CO_LIVE = new Set(['Good Standing', 'Delinquent', 'Exists', 'Noncompliant', 'Registered Agent Resigned']);
// Connecticut writes "no address" in words.
const CT_BLANK = /^(no information provided|none|n\/a|na|unknown)$/i;

function registration({ type, formed, standing, jurisdiction, naics }) {
  return {
    registration: {
      entity_type: type || undefined,
      formed: formed || undefined,
      standing: standing || undefined,
      jurisdiction: jurisdiction || undefined,
      naics: naics || undefined,
    },
  };
}

const facts = (fields) => JSON.parse(JSON.stringify(registration(fields)));

const orSos = {
  key: 'or_sos',
  files: () => [{ role: 'active', name: 'or-sos-active.csv', url: config.SOURCES.or_sos.files.active.url }],
  async stage(ctx) {
    const { normalize: n } = ctx;
    const rows = ctx.table ? await ctx.table('or_sos_rows', `registry text, row_no int, priority int, name text, name_folded text,
      address text, city text, state text, zipcode text, address_hash varchar(64), is_home_like boolean,
      entity_type text, formed date, jurisdiction text, person text, person_role text`) : null;
    const folded = rows ? null : new Map();
    const registries = new Set();
    let read = 0;
    const PRIORITY = { 'PRINCIPAL PLACE OF BUSINESS': 1, 'MAILING ADDRESS': 2 };
    for await (const row of ctx.csvRows(ctx.file('active'), {
      label: 'Oregon SOS file',
      columns: ['registrynumber', 'businessname', 'entitytype', 'registrydate', 'associatednametype', 'firstname', 'middlename',
        'lastname', 'address', 'addresscontinued', 'city', 'state', 'zip', 'jurisdiction'],
    })) {
      const registry = row.registrynumber.replace(/\s/g, '');
      if (!registry) continue;
      if (!registries.has(registry)) {
        if (ctx.limit && registries.size >= ctx.limit) break;
        registries.add(registry);
      }
      read += 1;
      const priority = PRIORITY[row.associatednametype] || 3;
      const record = ctx.makeRecord({ source_id: registry, kind: 'registration', name: row.businessname, address: row.address, address2: row.addresscontinued, city: row.city, state: row.state, zipcode: row.zip });
      const person = [row.firstname, row.middlename, row.lastname].map(n.clean).filter(Boolean).join(' ');
      const entityType = entityKind(row.entitytype);
      const formed = n.isoDate(row.registrydate);
      const jurisdiction = n.clean(row.jurisdiction) || 'OR';
      if (rows) {
        await rows.add({
          registry,
          row_no: read,
          priority,
          name: record.name,
          name_folded: record.name_folded,
          address: priority <= 2 ? record.address : null,
          city: priority <= 2 ? record.city : null,
          state: priority <= 2 ? record.state : null,
          zipcode: priority <= 2 ? record.zipcode : null,
          address_hash: priority <= 2 ? record.address_hash : null,
          is_home_like: record.is_home_like,
          entity_type: entityType,
          formed,
          jurisdiction,
          person: person || null,
          person_role: person ? titleCase(row.associatednametype) : null,
        });
      } else {
        const cur = folded.get(registry);
        if (!cur) {
          folded.set(registry, {
            registry,
            namePriority: priority,
            name: record.name,
            addrPriority: priority <= 2 ? priority : 99,
            address: priority <= 2 ? record.address : null,
            city: priority <= 2 ? record.city : null,
            state: priority <= 2 ? record.state : null,
            zipcode: priority <= 2 ? record.zipcode : null,
            is_home_like: priority <= 2 ? record.is_home_like : true,
            entity_type: entityType,
            formed,
            jurisdiction,
          });
        } else {
          if (priority < cur.namePriority) {
            cur.namePriority = priority;
            cur.name = record.name;
          }
          if (priority <= 2 && priority < cur.addrPriority) {
            cur.addrPriority = priority;
            cur.address = record.address;
            cur.city = record.city;
            cur.state = record.state;
            cur.zipcode = record.zipcode;
            cur.is_home_like = record.is_home_like;
          }
          if (formed && (!cur.formed || formed < cur.formed)) cur.formed = formed;
        }
      }
    }
    ctx.rowsRead = registries.size;
    if (!rows) {
      for (const item of folded.values()) {
        const kept = await ctx.put({
          source_id: item.registry,
          kind: 'registration',
          name: item.name,
          address: item.address,
          city: item.city,
          state: item.state || 'OR',
          zipcode: item.zipcode,
          status: 'ACTIVE',
          valid_from: item.formed,
          is_individual: false,
          is_home_like: item.is_home_like,
          identifiers: { state_entity_id: item.registry },
          facts: facts({ type: item.entity_type, formed: item.formed, standing: 'ACTIVE', jurisdiction: item.jurisdiction }),
          private_people: [],
        });
        if (!kept) break;
      }
      return;
    }
    await rows.flush();
    await ctx.query(`
      INSERT INTO pg_temp.pbr_stage (source_id, kind, name, name_folded, address, city, state, zipcode, address_hash,
        status, valid_from, is_individual, is_home_like, identifiers, facts, private_people)
      SELECT registry, 'registration',
             (array_agg(name ORDER BY priority, row_no))[1], (array_agg(name_folded ORDER BY priority, row_no))[1],
             (array_agg(address ORDER BY priority, row_no) FILTER (WHERE priority <= 2))[1],
             (array_agg(city ORDER BY priority, row_no) FILTER (WHERE priority <= 2))[1],
             COALESCE((array_agg(state ORDER BY priority, row_no) FILTER (WHERE priority <= 2))[1], 'OR'),
             (array_agg(zipcode ORDER BY priority, row_no) FILTER (WHERE priority <= 2))[1],
             (array_agg(address_hash ORDER BY priority, row_no) FILTER (WHERE priority <= 2))[1],
             'ACTIVE', min(formed), false,
             COALESCE((array_agg(is_home_like ORDER BY priority, row_no) FILTER (WHERE priority <= 2))[1], true),
             jsonb_build_object('state_entity_id', registry),
             jsonb_build_object('registration', jsonb_strip_nulls(jsonb_build_object(
               'entity_type', (array_agg(entity_type ORDER BY row_no))[1],
               'formed', min(formed),
               'standing', 'ACTIVE',
               'jurisdiction', (array_agg(jurisdiction ORDER BY row_no))[1]))),
             COALESCE(jsonb_agg(DISTINCT jsonb_build_object('name', person, 'role', person_role)) FILTER (WHERE person IS NOT NULL), '[]'::jsonb)
        FROM pg_temp.or_sos_rows
       GROUP BY registry
      ON CONFLICT (source_id) DO NOTHING`);
  },
};

const nyDos = {
  key: 'ny_dos',
  files: () => [{ role: 'active', name: 'ny-dos-active.csv', url: config.SOURCES.ny_dos.files.active.url }],
  async stage(ctx) {
    const { normalize: n } = ctx;
    let kept = 0;
    for await (const row of ctx.csvRows(ctx.file('active'), {
      label: 'New York DOS file',
      columns: ['dosid', 'currententityname', 'initialdosfilingdate', 'jurisdiction', 'entitytype', 'dosprocessname',
        'ceoname', 'registeredagentname', 'locationaddress1', 'locationaddress2', 'locationcity', 'locationstate', 'locationzip'],
      optional: ['dosprocesscity', 'dosprocessstate', 'dosprocesszip'],
    })) {
      const id = row.dosid.replace(/\s/g, '');
      if (!id) continue;
      const formed = n.isoDate(row.initialdosfilingdate);
      // Nine in ten give no location. Where the company takes its own legal mail in New York, that is its town; the street is
      // left out, since for a small one it is often somebody's home.
      const own = !row.locationcity && /^(ny|new york)$/i.test(row.dosprocessstate) && n.nameFolded(row.dosprocessname) === n.nameFolded(row.currententityname);
      const more = await ctx.put({
        source_id: id,
        kind: 'registration',
        name: row.currententityname,
        address: row.locationaddress1,
        address2: row.locationaddress2,
        city: row.locationcity || (own ? row.dosprocesscity : null),
        state: row.locationstate || 'NY',
        zipcode: row.locationzip || (own ? row.dosprocesszip : null),
        status: 'ACTIVE',
        valid_from: formed,
        identifiers: { state_entity_id: id },
        facts: facts({ type: entityKind(row.entitytype), formed, standing: 'ACTIVE', jurisdiction: n.clean(row.jurisdiction) }),
        private_people: [
          { name: row.ceoname, role: 'ceo' },
          { name: row.dosprocessname, role: 'process' },
          { name: row.registeredagentname, role: 'agent' },
        ],
      });
      if (!more) break;
      kept += 1;
    }
    ctx.rowsRead = kept;
  },
};

const coSos = {
  key: 'co_sos',
  files: () => [{ role: 'entities', name: 'co-sos-entities.csv', url: config.SOURCES.co_sos.files.entities.url }],
  async stage(ctx) {
    const { normalize: n } = ctx;
    let kept = 0;
    for await (const row of ctx.csvRows(ctx.file('entities'), {
      label: 'Colorado SOS file',
      columns: ['entityid', 'entityname', 'principaladdress1', 'principaladdress2', 'principalcity', 'principalstate',
        'principalzipcode', 'entitystatus', 'jurisdictonofformation', 'entitytype', 'agentfirstname', 'agentmiddlename',
        'agentlastname', 'entityformdate'],
    })) {
      const id = row.entityid.replace(/\s/g, '');
      if (!id) continue;
      const standing = n.clean(row.entitystatus);
      if (ctx.scope.activeOnly && !CO_LIVE.has(standing)) continue;
      const formed = n.isoDate(row.entityformdate);
      const agent = [row.agentfirstname, row.agentmiddlename, row.agentlastname].map(n.clean).filter(Boolean).join(' ');
      const more = await ctx.put({
        source_id: id,
        kind: 'registration',
        name: row.entityname,
        address: row.principaladdress1,
        address2: row.principaladdress2,
        city: row.principalcity,
        state: row.principalstate,
        zipcode: row.principalzipcode,
        status: standing,
        valid_from: formed,
        identifiers: { state_entity_id: id },
        facts: facts({ type: CO_TYPES[row.entitytype] || entityKind(row.entitytype), formed, standing, jurisdiction: n.clean(row.jurisdictonofformation) }),
        private_people: agent ? [{ name: agent, role: 'agent' }] : [],
      });
      if (!more) break;
      kept += 1;
    }
    ctx.rowsRead = kept;
  },
};

const ctSos = {
  key: 'ct_sos',
  files: () => [{ role: 'master', name: 'ct-sos-master.csv', url: config.SOURCES.ct_sos.files.master.url }],
  async stage(ctx) {
    const { normalize: n } = ctx;
    let kept = 0;
    for await (const row of ctx.csvRows(ctx.file('master'), {
      label: 'Connecticut business master file',
      columns: ['name', 'businesstype', 'status', 'accountnumber', 'dateregistration', 'businessstreet', 'businessunit',
        'businesscity', 'businessstate', 'businesszip', 'stateorterritoryformation', 'naicscode'],
    })) {
      const id = row.accountnumber.replace(/\s/g, '');
      if (!id) continue;
      const standing = n.clean(row.status);
      if (ctx.scope.activeOnly && standing !== 'Active') continue;
      const street = CT_BLANK.test(row.businessstreet) ? '' : row.businessstreet;
      const formed = n.isoDate(row.dateregistration);
      const more = await ctx.put({
        source_id: id,
        kind: 'registration',
        name: row.name,
        address: street,
        address2: street ? row.businessunit : '',
        city: CT_BLANK.test(row.businesscity) ? '' : row.businesscity,
        state: row.businessstate,
        zipcode: row.businesszip,
        status: standing ? standing.toUpperCase() : null,
        valid_from: formed,
        identifiers: { state_entity_id: id },
        facts: facts({ type: entityKind(row.businesstype), formed, standing, jurisdiction: n.clean(row.stateorterritoryformation), naics: n.clean(row.naicscode) }),
        private_people: [],
      });
      if (!more) break;
      kept += 1;
    }
    ctx.rowsRead = kept;
  },
};

// Florida's corporate data file: [start (1-based), length] as published.
const FL = {
  number: [1, 12], name: [13, 192], status: [205, 1], filingType: [206, 15], address1: [221, 42], address2: [263, 42],
  city: [305, 28], state: [333, 2], zip: [335, 10], fileDate: [473, 8], fei: [481, 14], agentName: [545, 42], agentType: [587, 1],
};
const FL_TYPES = {
  DOMP: 'Corporation', FORP: 'Corporation', DOMNP: 'Nonprofit corporation', FORNP: 'Nonprofit corporation',
  DOMLP: 'Limited partnership', FORLP: 'Limited partnership', FLAL: 'LLC', FORL: 'LLC', NPREG: 'Nonprofit registration',
  TRUST: 'Declaration of trust', AGENT: 'Registered agent designation',
};
const FL_TITLES = { P: 'president', T: 'treasurer', C: 'chairman', V: 'vice_president', S: 'secretary', D: 'director' };
const field = (line, [start, length]) => line.slice(start - 1, start - 1 + length).trim();

async function* flLines(file) {
  const streams = [];
  if (/\.zip$/i.test(file)) {
    for (const entry of (await entries(file)).filter((item) => /\.txt$/i.test(item.name))) {
      const escaped = entry.name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      streams.push(() => entryStream(file, new RegExp(`^${escaped}$`)));
    }
  } else {
    streams.push(async () => fs.createReadStream(file, { encoding: 'latin1' }));
  }
  for (const open of streams) {
    const stream = await open();
    if (stream.setEncoding) stream.setEncoding('latin1');
    for await (const line of readline.createInterface({ input: stream, crlfDelay: Infinity })) {
      if (line.trim()) yield line;
    }
  }
}

const FL_SFTP = {
  host: 'sftp.floridados.gov',
  // The server's own keys, as it showed them on 2026-12-08.
  hostKeys: [
    'ecdsa-sha2-nistp256 AAAAE2VjZHNhLXNoYTItbmlzdHAyNTYAAAAIbmlzdHAyNTYAAABBBEoTyT4Kp6MNXcKhRwwN5Je/j7HAwtWvhXKT41h0x8l0SWEuPnh0QfhMHXMMhxvAItK5y/CoUZBTeO8aVmGJ/TE=',
    'ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIIFRdq4ekBu4hkT7QRm+frcyLZFQZplBp63gRcEm0Kwq',
  ],
  remote: 'doc/quarterly/cor/cordata.zip',
};
const flLogin = () => ({ user: String(process.env.FL_SUNBIZ_SFTP_USER || '').trim(), password: String(process.env.FL_SUNBIZ_SFTP_PASSWORD || '').trim() });

const flSunbiz = {
  key: 'fl_sunbiz',
  /** Whether this machine holds the Division's public login, so the file needs no operator. */
  canFetch: () => Boolean(flLogin().user && flLogin().password),
  files: () => [{
    role: 'quarterly',
    name: 'fl-cordata.zip',
    ...(flSunbiz.canFetch() ? { fetch: (dest) => sftpToFile({ ...FL_SFTP, ...flLogin(), dest, label: 'Florida corporate file' }) } : {}),
  }],
  async stage(ctx) {
    const { normalize: n } = ctx;
    const file = ctx.file('quarterly');
    if (!file) throw new Error('Florida\'s file needs FL_SUNBIZ_SFTP_USER and FL_SUNBIZ_SFTP_PASSWORD, or --file quarterly=<path>');
    let kept = 0;
    for await (const line of flLines(file)) {
      if (line.length < 600) throw new Error('The Florida file no longer has 1440-character records');
      const number = field(line, FL.number);
      if (!number) continue;
      const active = field(line, FL.status) === 'A';
      if (ctx.scope.activeOnly && !active) continue;
      const formed = n.isoDate(field(line, FL.fileDate), { order: 'mdy' });
      const fei = field(line, FL.fei).replace(/\D/g, '');
      const people = [];
      if (field(line, FL.agentType) === 'P') people.push({ name: field(line, FL.agentName), role: 'agent' });
      for (let k = 0; k < 6; k += 1) {
        const at = 669 + 128 * k;
        if (field(line, [at + 4, 1]) !== 'P') continue;
        const title = field(line, [at, 4]);
        people.push({ name: field(line, [at + 5, 42]), role: FL_TITLES[title.charAt(0)] || 'officer' });
      }
      const more = await ctx.put({
        source_id: number,
        kind: 'registration',
        name: field(line, FL.name),
        address: field(line, FL.address1),
        address2: field(line, FL.address2),
        city: field(line, FL.city),
        state: field(line, FL.state) || 'FL',
        zipcode: field(line, FL.zip),
        status: active ? 'ACTIVE' : 'INACTIVE',
        valid_from: formed,
        identifiers: { state_entity_id: number, ein: fei.length === 9 ? fei : null },
        facts: facts({ type: FL_TYPES[field(line, FL.filingType)] || null, formed, standing: active ? 'ACTIVE' : 'INACTIVE', jurisdiction: 'FL' }),
        private_people: people,
      });
      if (!more) break;
      kept += 1;
    }
    ctx.rowsRead = kept;
  },
};

module.exports = { or_sos: orSos, ny_dos: nyDos, co_sos: coSos, ct_sos: ctSos, fl_sunbiz: flSunbiz, entityKind };
