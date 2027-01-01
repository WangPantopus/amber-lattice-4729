'use strict';

/**
 * Free public lists added on December 28, 2026, after a review of what the earlier waves left out:
 *   dol_5500        employers with a retirement or benefit plan (U.S. Department of Labor, Form 5500 and 5500-SF)
 *   irs_ptin        tax preparers' firms (IRS list of PTIN holders)
 *   va_sos          Virginia's corporations and LLCs (State Corporation Commission, on data.virginia.gov)
 *   va_dpor         Virginia's trade and professional licences
 *   ca_abc          California's alcohol licences
 *   ca_cslb         California's licensed contractors
 *   longbeach_biz, sacramento_biz, anaheim_biz   city business licences
 *   ia_sos          Iowa's active companies (Secretary of State, on data.iowa.gov)
 *   sec_companies   the headquarters of listed companies (backend/data/known-companies.ndjson, from the SEC)
 *   il_sos          Illinois's corporations and LLCs, from files a person downloads (the site forbids automated queries)
 *
 * The same privacy rules as the other readers: no email column is read; a person's name is never a business's unless the
 * person trades under another one; an individual is found by licence number or phone only, with no street.
 */

const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const readline = require('node:readline');
const { Readable } = require('node:stream');
const config = require('../../../config/publicRecordSources');
const { arcgisQueryToFile, downloadToFile } = require('../download');
const { entryStream } = require('../zip');
const { looksLikePersonName } = require('../normalize');
const { entityKind } = require('./registries');

const USER_AGENT = 'PantopusBot/1.0 (public records loader)';
const urlOf = (key, role) => config.SOURCES[key].files[role].url;
const hashId = (prefix, key) => `${prefix}${crypto.createHash('sha1').update(key).digest('hex').slice(0, 16).toUpperCase()}`;

function titleCase(text) {
  const s = String(text || '').replace(/\s+/g, ' ').trim();
  if (!s) return null;
  if (s !== s.toUpperCase() && s !== s.toLowerCase()) return s;
  return s.toLowerCase().replace(/(?<![a-z]['’])\b([a-z])/g, (letter) => letter.toUpperCase())
    .replace(/\b(Llc|Llp|Lp|Pc|Pllc|Cpa|Hvac|Dba|Usa|Us)\b/g, (word) => word.toUpperCase());
}

function domainOf(raw) {
  const host = (/^(?:https?:\/\/)?(?:www\.)?([^/:?#\s]+)/.exec(String(raw || '').trim().toLowerCase()) || [])[1] || '';
  return /^[a-z0-9.-]+\.[a-z]{2,}$/.test(host) && !host.includes('@') ? host.replace(/\.$/, '') : null;
}

const words = (text) => String(text || '').toLowerCase().split(/[^\p{L}']+/u).filter(Boolean);

/** Trades under a person's own name: every word of the business's name is in the person's, or it reads as a person's name. */
function underOwnName(business, person) {
  const theirs = new Set(words(person));
  const own = words(business);
  return looksLikePersonName(business) || (own.length > 1 && theirs.size > 0 && own.every((word) => theirs.has(word)));
}

const wanted = (scope) => (Array.isArray(scope.states) ? new Set(scope.states) : null);
const day = (ms) => (Number.isFinite(ms) && ms ? new Date(ms).toISOString().slice(0, 10) : null);

async function* jsonLines(file) {
  for await (const line of readline.createInterface({ input: fs.createReadStream(file, { encoding: 'utf8' }), crlfDelay: Infinity })) {
    if (line) yield JSON.parse(line);
  }
}

// ── Employers with a Form 5500 or 5500-SF on file, by EIN ───────────────────────────────────────────────────────────
// A plan year's file starts small in the year after it and grows for eighteen months, so the last three years are read and
// each employer keeps its newest filing.
const FORMS = {
  sf: { file: (year) => `F_5500_SF_${year}_Latest`, kind: 'sfplanentitycd', kinds: /^[123]$/, prefix: 'sf',
    name: 'sfsponsorname', dba: 'sfsponsordfedbaname', ein: 'sfsponsein', phone: 'sfsponsphonenum', naics: 'sfbusinesscode',
    at: ['sfsponslocus', 'sfsponsus'] },
  // Not the plans of several employers (a union's trust) and not a bank's or insurer's pooled account.
  full: { file: (year) => `F_5500_${year}_Latest`, kind: 'typeplanentitycd', kinds: /^2$/, prefix: '',
    name: 'sponsordfename', dba: 'sponsdfedbaname', ein: 'sponsdfeein', phone: 'sponsdfephonenum', naics: 'businesscode',
    at: ['sponsdfelocus', 'sponsdfemailus'] },
};

const dol5500 = {
  key: 'dol_5500',
  async files() {
    const found = [];
    for (let year = new Date().getUTCFullYear(); year > new Date().getUTCFullYear() - 5 && found.length < 6; year -= 1) {
      const urls = Object.entries(FORMS).map(([form, { file }]) => [form, `${urlOf('dol_5500', 'filings')}/${year}/Latest/${file(year)}.zip`]);
      const there = await Promise.all(urls.map(([, url]) => fetch(url, { method: 'HEAD', headers: { 'User-Agent': USER_AGENT }, signal: AbortSignal.timeout(60000) })
        .then((response) => {
          if (response.status >= 500) throw new Error(`Form 5500 of ${year} answered ${response.status}`);
          return response.ok && !/html/i.test(response.headers.get('content-type') || '');
        })));
      if (there.every(Boolean)) found.push(...urls.map(([form, url]) => ({ role: `${form}_${year}`, name: `dol-${form}-${year}.zip`, url })));
    }
    if (!found.length) throw new Error('No Form 5500 files were found');
    return found;
  },
  async stage(ctx) {
    const { normalize: n } = ctx;
    const states = wanted(ctx.scope);
    const newest = new Map();
    for (let year = new Date().getUTCFullYear(); year > new Date().getUTCFullYear() - 5; year -= 1) {
      for (const [form, f] of Object.entries(FORMS)) {
        const file = ctx.file(`${form}_${year}`);
        if (!file) continue;
        const stream = await entryStream(file, /\.csv$/i);
        if (!stream) throw new Error(`Form 5500 of ${year} holds no CSV`);
        const address = f.at.flatMap((at) => ['address1', 'address2', 'city', 'state', 'zip'].map((part) => `${at}${part}`));
        for await (const row of ctx.csvRows(stream, {
          label: `Form 5500 ${form} ${year}`,
          columns: [f.kind, f.name, f.ein, f.phone, f.naics, 'datereceived', ...address],
          optional: [f.dba],
        })) {
          const ein = row[f.ein].replace(/\D/g, '');
          const received = n.isoDate(row.datereceived) || '';
          if (ein.length !== 9 || !f.kinds.test(row[f.kind]) || (newest.get(ein)?.received || '') >= (received || '0')) continue;
          const at = f.at.find((prefix) => row[`${prefix}address1`]) || f.at[1];
          const state = n.state(row[`${at}state`]);
          if (!state || (states && !states.has(state))) continue;
          const legal = n.clean(row[f.name]);
          const name = n.clean(row[f.dba]) || legal;
          if (!name) continue;
          newest.set(ein, {
            received, name, legal, state, phone: row[f.phone], naics: row[f.naics].replace(/\D/g, ''),
            address: row[`${at}address1`], address2: row[`${at}address2`], city: row[`${at}city`], zip: row[`${at}zip`],
          });
        }
      }
    }
    for (const [ein, item] of newest) {
      const individual = looksLikePersonName(item.name);
      const more = await ctx.put({
        source_id: ein,
        kind: 'registration',
        name: titleCase(item.name),
        address: individual ? null : item.address,
        address2: individual ? null : item.address2,
        city: titleCase(item.city),
        state: item.state,
        zipcode: item.zip,
        phone: item.phone,
        status: 'ACTIVE',
        source_updated_at: item.received || null,
        is_individual: individual,
        is_home_like: individual || undefined,
        individual_credential: false,
        identifiers: { ein },
        facts: { registration: { entity_type: 'Employer', ...(/^[1-9]\d{5}$/.test(item.naics) && !/^9{6}$/.test(item.naics) ? { naics: item.naics } : {}) } },
        private_people: [],
      });
      if (!more) break;
    }
    ctx.rowsRead = newest.size;
  },
};

// ── Tax preparers' firms ─────────────────────────────────────────────────────────────────────────────────────────────
// One row per firm, name and ZIP together, however many preparers it has. Preparers are never read as businesses: a firm
// that is only its preparer's name is an individual, and a preparer with no firm is left out.
const irsPtin = {
  key: 'irs_ptin',
  files: () => [{ role: 'holders', name: 'irs-ptin.zip', url: urlOf('irs_ptin', 'holders') }],
  async stage(ctx) {
    const { normalize: n } = ctx;
    const states = wanted(ctx.scope);
    const stream = await entryStream(ctx.file('holders'), /^foia-extract\.csv$/i);
    if (!stream) throw new Error('The IRS file no longer holds foia-extract.csv');
    stream.setEncoding('latin1');
    const firms = new Map();
    for await (const row of ctx.csvRows(stream, {
      label: 'IRS preparer list',
      columns: ['lastname', 'firstname', 'middlename', 'dba', 'busaddrline1', 'busaddrline2', 'busaddrcity', 'busstcode', 'busaddrzip', 'website', 'busphnenbr'],
      optional: ['buscntrycde'],
    })) {
      const name = n.clean(row.dba);
      const state = n.state(row.busstcode);
      if (!name || !/[a-z]{2}/i.test(name) || /^(n\/?a|none|self( employed)?|same)$/i.test(name) || !state || (states && !states.has(state))) continue;
      const key = `${n.nameFolded(name)}|${state}|${n.zipcode(row.busaddrzip) || ''}`;
      const own = underOwnName(name, `${row.firstname} ${row.middlename} ${row.lastname}`);
      const firm = firms.get(key);
      if (!firm) firms.set(key, { ...row, name, state, own });
      else {
        firm.own = firm.own || own;
        for (const column of ['busphnenbr', 'website', 'busaddrline1']) firm[column] = firm[column] || row[column];
      }
    }
    for (const [key, firm] of firms) {
      const more = await ctx.put({
        source_id: hashId('PTIN', key),
        kind: 'registration',
        name: titleCase(firm.name),
        address: firm.own ? null : firm.busaddrline1,
        address2: firm.own ? null : firm.busaddrline2,
        city: titleCase(firm.busaddrcity),
        state: firm.state,
        zipcode: firm.busaddrzip,
        phone: firm.busphnenbr,
        website_domain: domainOf(firm.website),
        status: 'ACTIVE',
        is_individual: firm.own,
        is_home_like: firm.own || undefined,
        individual_credential: false,
        identifiers: {},
        facts: { registration: { entity_type: 'Tax preparation', naics: '541213' } },
        private_people: [],
      });
      if (!more) break;
    }
    ctx.rowsRead = firms.size;
  },
};

// ── Virginia companies ───────────────────────────────────────────────────────────────────────────────────────────────
// The state writes its own name in full, and normalize.state would read "Virginia" as the Virgin Islands.
const vaSos = {
  key: 'va_sos',
  files: () => ['llc', 'corporation'].map((role) => ({ role, name: `va-sos-${role}.csv`, url: urlOf('va_sos', role) })),
  async stage(ctx) {
    const { normalize: n } = ctx;
    const seen = new Set();
    for (const role of ['llc', 'corporation']) {
      for await (const row of ctx.csvRows(ctx.file(role), {
        label: `Virginia ${role} file`,
        columns: ['entityid', 'name', 'status', 'incorpdate', 'incorpstate', 'street1', 'street2', 'city', 'state', 'zip'],
      })) {
        const id = row.entityid.replace(/\s/g, '');
        const name = n.clean(row.name);
        if (!id || !name || seen.has(id) || (ctx.scope.activeOnly && row.status !== 'ACTIVE')) continue;
        // A company of another state that does business here is on its own state's list.
        if (row.state && !/^(virginia|va)$/i.test(row.state)) continue;
        seen.add(id);
        const formed = n.isoDate(row.incorpdate);
        const more = await ctx.put({
          source_id: id,
          kind: 'registration',
          name,
          address: row.street1,
          address2: row.street2,
          city: row.city,
          state: 'VA',
          zipcode: row.zip,
          status: 'ACTIVE',
          valid_from: formed,
          source_updated_at: config.SOURCES.va_sos.files[role].as_of,
          is_individual: false,
          identifiers: { state_entity_id: id },
          facts: { registration: { entity_type: role === 'llc' ? 'LLC' : entityKind('Corporation'), ...(formed ? { formed } : {}), standing: 'ACTIVE' } },
          private_people: [],
        });
        if (!more) return;
      }
    }
    ctx.rowsRead = seen.size;
  },
};

// ── Virginia trade and professional licences ─────────────────────────────────────────────────────────────────────────
// By board and occupation. What isn't here is a person's licence, found by its number only.
const DPOR_FIRMS = {
  2701: 'Class A contractor', 2705: 'Contractor', 2707: 'Building energy analyst', 1202: 'Cosmetology salon', 1205: 'Cosmetology school',
  1208: 'Nail salon', 1209: 'Nail school', 1218: 'Waxing salon', 1219: 'Waxing school', 1303: 'Barber school', 1304: 'Barber shop',
  1232: 'Tattoo parlor', 1238: 'Permanent cosmetic tattoo salon', 1242: 'Body piercing salon', 1246: 'Body piercing salon', 1266: 'Day spa',
  1267: 'Esthetics school', '0226': 'Real estate firm', '0211': 'Real estate school', '0405': 'Architecture or engineering firm',
  '0407': 'Architecture or engineering firm', '0413': 'Architecture or engineering firm', '0501': 'Community association manager',
  2906: 'Auction firm', 2908: 'Auction firm', 3306: 'Asbestos contractor', 3333: 'Asbestos laboratory', 3334: 'Asbestos laboratory',
  3358: 'Lead abatement contractor', 4008: 'Appraisal firm', 4009: 'Appraisal management company', 4901: 'Cemetery company',
};
// Owners' associations, time-shares, condominiums, single events and cemeteries as places: no businesses.
const DPOR_SKIP = /^(0510|0550|0515|0516|0517|0524|0525|4107|4108|4902)/;

const vaDpor = {
  key: 'va_dpor',
  files: () => [{
    role: 'current',
    name: 'va-dpor.ndjson',
    async fetch(dest) {
      const page = urlOf('va_dpor', 'current');
      const response = await fetch(page, { headers: { 'User-Agent': USER_AGENT }, signal: AbortSignal.timeout(60000) });
      if (!response.ok) throw new Error(`Virginia's licence page answered ${response.status}`);
      const links = [...new Set([...(await response.text()).matchAll(/href="([^"]+\/([0-9a-z]+)__crnt\.txt)"/g)].filter(([, , code]) => !DPOR_SKIP.test(code)).map(([, link]) => link))];
      if (links.length < 100) throw new Error(`Virginia's licence page lists ${links.length} files, about 160 expected`);
      const out = fs.createWriteStream(dest);
      let next = 0;
      try {
        await Promise.all(Array.from({ length: 4 }, async () => {
          while (next < links.length) {
            const part = `${dest}.${next}`;
            const url = new URL(links[next], page).href;
            next += 1;
            await downloadToFile(url, part, { label: 'Virginia licence list' });
            const [header, ...rows] = fs.readFileSync(part, 'latin1').split(/\r?\n/).map((line) => line.split('\t'));
            fs.rmSync(part);
            const at = Object.fromEntries(['BOARD', 'OCCUPATION', 'CERTIFICATE #', 'INDIVIDUAL NAME', 'BUSINESS NAME', 'FIRST LINE ADDRESS',
              'SECOND LINE ADDRESS', 'CITY', 'STATE', 'FIVE DIGIT ZIP CODE', 'EXPIRATION DATE', 'CERTIFICATION DATE'].map((column) => [column, header.indexOf(column)]));
            const missing = Object.keys(at).filter((column) => at[column] < 0);
            if (missing.length) throw new Error(`Virginia's licence list no longer has ${missing.join(', ')}`);
            // Only these columns are kept: the lists hold email addresses too.
            for (const row of rows) if (row.length >= header.length - 1) out.write(`${JSON.stringify(Object.fromEntries(Object.entries(at).map(([column, i]) => [column, (row[i] || '').trim()])))}\n`);
          }
        }));
      } finally {
        await new Promise((resolve, reject) => { out.end((error) => (error ? reject(error) : resolve())); });
      }
    },
  }],
  async stage(ctx) {
    const { normalize: n } = ctx;
    const seen = new Set();
    for await (const row of jsonLines(ctx.file('current'))) {
      const code = `${row.BOARD.padStart(2, '0')}${row.OCCUPATION.padStart(2, '0')}`;
      const id = `${code}${row['CERTIFICATE #']}`;
      const business = n.clean(row['BUSINESS NAME']);
      const person = n.clean(row['INDIVIDUAL NAME']);
      const expires = n.isoDate(row['EXPIRATION DATE']);
      if (!row['CERTIFICATE #'] || !(business || person) || seen.has(id) || row.STATE !== 'VA') continue;
      if (ctx.scope.activeOnly && expires && expires < ctx.today) continue;
      seen.add(id);
      const firm = DPOR_FIRMS[code];
      const individual = !business || underOwnName(business, person);
      const since = n.isoDate(row['CERTIFICATION DATE']);
      const more = await ctx.put({
        source_id: id,
        kind: 'contractor_licence',
        name: individual ? business || person : titleCase(business),
        address: individual ? null : row['FIRST LINE ADDRESS'],
        address2: individual ? null : row['SECOND LINE ADDRESS'],
        city: titleCase(row.CITY),
        state: 'VA',
        zipcode: row['FIVE DIGIT ZIP CODE'],
        status: 'ACTIVE',
        valid_from: since,
        valid_until: expires,
        is_individual: individual,
        individual_credential: !firm && !business,
        identifiers: { licence: id },
        facts: { licence: { type: firm || 'Professional license', since, expires } },
        private_people: business && person ? [{ name: person, role: 'licensee' }] : [],
      });
      if (!more) break;
    }
    ctx.rowsRead = seen.size;
  },
};

// ── California alcohol licences ──────────────────────────────────────────────────────────────────────────────────────
// The kinds held at a shop, a restaurant or a bar, or by a maker or seller. A caterer's, an event's and a portable bar's
// permit is held beside one of these.
const ABC_TYPES = {
  20: 'Off-sale beer and wine', 21: 'Off-sale general', 40: 'On-sale beer', 41: 'Restaurant, beer and wine', 42: 'Bar, beer and wine',
  47: 'Restaurant, general', 48: 'Bar, general', 49: 'Seasonal, general', 51: 'Club', 52: "Veterans' club", 57: 'Special on-sale, general',
  59: 'Seasonal, beer and wine', 61: 'On-sale beer, public premises', 67: 'Bed and breakfast', 70: 'Hotel, restrictive', 75: 'Brewpub',
  80: 'Bed and breakfast', 87: 'Neighborhood restaurant', '01': 'Beer manufacturer', '02': 'Winegrower', '04': 'Distilled spirits manufacturer',
  '09': 'Beer and wine importer', 10: 'Beer importer', 12: 'Distilled spirits importer', 17: 'Beer and wine wholesaler', 18: 'Distilled spirits wholesaler',
  22: 'Wine blender', 23: 'Small brewer', 74: 'Craft distiller', 82: 'Direct wine shipper', 85: 'Limited off-sale wine',
};

/** The file's rows without its first line, "Updated Sunday 27th of December 2026 02:50:23 AM". */
async function* withoutFirstLine(stream) {
  let head = '';
  let past = false;
  for await (const chunk of stream) {
    if (past) { yield chunk; continue; }
    head += chunk;
    const end = head.indexOf('\n');
    if (end < 0) continue;
    past = true;
    yield head.slice(end + 1);
  }
}

const caAbc = {
  key: 'ca_abc',
  files: () => [{ role: 'licences', name: 'ca-abc.zip', url: urlOf('ca_abc', 'licences') }],
  async stage(ctx) {
    const { normalize: n } = ctx;
    const stream = await entryStream(ctx.file('licences'), /\.csv$/i);
    if (!stream) throw new Error("California's alcohol licence file holds no CSV");
    const places = new Map();
    for await (const row of ctx.csvRows(Readable.from(withoutFirstLine(stream)), {
      label: 'California alcohol licences',
      columns: ['licensetype', 'filenumber', 'licorapp', 'typestatus', 'typeorigissdate', 'expirdate', 'primaryname', 'premaddr1', 'premaddr2',
        'premcity', 'premstate', 'premzip', 'dbaname'],
    })) {
      if (row.licorapp !== 'LIC' || !row.filenumber || !ABC_TYPES[row.licensetype]) continue;
      if (ctx.scope.activeOnly && row.typestatus !== 'ACTIVE') continue;
      if (row.premstate !== 'CA') continue;
      const place = places.get(row.filenumber);
      if (place) place.types.push(row.licensetype);
      else places.set(row.filenumber, { ...row, types: [row.licensetype] });
    }
    for (const [id, row] of places) {
      const dba = n.clean(row.dbaname);
      const holder = n.clean(row.primaryname);
      const name = dba || holder;
      if (!name) continue;
      const individual = !dba && looksLikePersonName(holder);
      const types = row.types.sort();
      const more = await ctx.put({
        source_id: id,
        kind: 'liquor_licence',
        name: titleCase(name),
        permit: individual ? null : { types },
        address: individual ? null : row.premaddr1,
        address2: individual ? null : row.premaddr2,
        city: titleCase(row.premcity),
        state: 'CA',
        zipcode: row.premzip,
        status: 'ACTIVE',
        is_individual: individual,
        individual_credential: false,
        identifiers: { licence: id },
        facts: { trade: { kind: 'liquor', type: ABC_TYPES[types[0]] } },
        private_people: [],
      });
      if (!more) break;
    }
    ctx.rowsRead = places.size;
  },
};

// ── California contractors ───────────────────────────────────────────────────────────────────────────────────────────
// The board gives its file through a form: choose "License Master", then "CSV". No sign-in and no puzzle. Some nights the
// page says there is no file, and answers with an empty one.
async function fetchCslb(dest) {
  const page = urlOf('ca_cslb', 'master');
  const jar = new Map();
  const unescape = (text) => text.replace(/&#39;/g, "'").replace(/&quot;/g, '"').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');
  const ask = async (html, target) => {
    const hidden = html ? [...html.matchAll(/<input type="hidden" name="([^"]+)"[^>]*? value="([^"]*)"/g)].map(([, name, value]) => [name, unescape(value)]) : [];
    const response = await fetch(page, {
      method: html ? 'POST' : 'GET',
      headers: { 'User-Agent': USER_AGENT, Cookie: [...jar].map(([name, value]) => `${name}=${value}`).join('; ') },
      ...(html ? { body: new URLSearchParams({ ...Object.fromEntries(hidden), 'ctl00$MainContent$ddlStatus': 'M', __EVENTTARGET: target, __EVENTARGUMENT: '' }) } : {}),
      signal: AbortSignal.timeout(20 * 60 * 1000),
    });
    if (!response.ok) throw new Error(`California's contractor page answered ${response.status}`);
    for (const cookie of response.headers.getSetCookie()) {
      const [, name, value] = /^([^=]+)=([^;]*)/.exec(cookie) || [];
      if (name) jar.set(name, value);
    }
    return response;
  };
  const chosen = await (await ask(await (await ask(null)).text(), 'ctl00$MainContent$ddlStatus')).text();
  const file = await ask(chosen, 'ctl00$MainContent$lbMasterCSV');
  if (/html/i.test(file.headers.get('content-type') || '')) throw new Error("California's contractor page gave a page instead of its file");
  await fs.promises.writeFile(dest, file.body);
  if (fs.statSync(dest).size < 1e6) throw new Error("California's contractor file is empty tonight");
}

const caCslb = {
  key: 'ca_cslb',
  files: () => [{ role: 'master', name: 'ca-cslb.csv', fetch: fetchCslb }],
  async stage(ctx) {
    const { normalize: n } = ctx;
    const seen = new Set();
    for await (const row of ctx.csvRows(ctx.file('master'), {
      label: 'California contractors',
      columns: ['licenseno', 'businessname', 'mailingaddress', 'city', 'state', 'zipcode', 'businessphone', 'businesstype', 'issuedate',
        'expirationdate', 'primarystatus'],
      optional: ['fullbusinessname', 'classificationss', 'classifications'],
    })) {
      const id = row.licenseno.replace(/\s/g, '');
      const name = n.clean(row.fullbusinessname) || n.clean(row.businessname);
      const expires = n.isoDate(row.expirationdate);
      if (!id || !name || seen.has(id) || n.state(row.state) !== 'CA') continue;
      if (ctx.scope.activeOnly && (!/^clear$/i.test(row.primarystatus) || (expires && expires < ctx.today))) continue;
      seen.add(id);
      const individual = looksLikePersonName(name);
      const since = n.isoDate(row.issuedate);
      const classes = (row.classificationss || row.classifications).split(/[|,;\s]+/).filter(Boolean).slice(0, 6);
      const more = await ctx.put({
        source_id: id,
        kind: 'contractor_licence',
        name: individual ? name : titleCase(name),
        address: individual ? null : row.mailingaddress,
        city: titleCase(row.city),
        state: 'CA',
        zipcode: row.zipcode,
        phone: row.businessphone,
        status: 'ACTIVE',
        valid_from: since,
        valid_until: expires,
        is_individual: individual,
        individual_credential: false,
        identifiers: { licence: id },
        facts: { licence: { type: 'Construction contractor', since, expires, ...(classes.length ? { specialties: classes } : {}) } },
        private_people: [],
      });
      if (!more) break;
    }
    ctx.rowsRead = seen.size;
  },
};

// ── City business licences on ArcGIS ─────────────────────────────────────────────────────────────────────────────────
function cityLicences(key, { where, outFields, read }) {
  return {
    key,
    files: () => [{
      role: 'active',
      name: `${key}-licences.ndjson`, // not `${key}.ndjson`, which the build writes its own rows to
      fetch: (dest) => arcgisQueryToFile({ url: urlOf(key, 'active'), where, outFields, pageSize: 1000, maxPages: 200, dest, label: config.SOURCES[key].label }),
    }],
    async stage(ctx) {
      const { normalize: n } = ctx;
      const seen = new Set();
      for await (const row of jsonLines(ctx.file('active'))) {
        const item = read(row, n);
        if (!item || !item.id || !item.name || seen.has(item.id)) continue;
        if (ctx.scope.activeOnly && item.expires && item.expires < ctx.today) continue;
        seen.add(item.id);
        const individual = item.individual;
        const more = await ctx.put({
          source_id: item.id,
          kind: 'registration',
          name: individual ? item.name : titleCase(item.name),
          permit: individual || item.home ? null : item.permit || null,
          address: individual || item.home ? null : item.street,
          city: titleCase(item.city),
          state: 'CA',
          zipcode: item.zip,
          phone: item.phone,
          status: 'ACTIVE',
          valid_from: item.since,
          valid_until: item.expires,
          is_individual: individual,
          is_home_like: individual || item.home || undefined,
          individual_credential: false,
          identifiers: { licence: item.id },
          facts: { registration: { entity_type: titleCase(item.type) || 'Business license', ...(item.since ? { formed: item.since } : {}), ...(item.naics ? { naics: item.naics } : {}) } },
          private_people: [],
        });
        if (!more) break;
      }
      ctx.rowsRead = seen.size;
    },
  };
}

// Rent from a building, a cell tower or a machine: nobody to call on at the address.
const NOT_A_BUSINESS_PLACE = /apartment house|\brental\b(?! (car|equipment|store))|cell site|vending machine|short-term rental|booth/i;

const longbeachBiz = cityLicences('longbeach_biz', {
  where: "LICSTATUS='Active' AND OUTSIDECITY='No'",
  outFields: 'OBJECTID,LICENSENO,LICCATDESC,DBANAME,FULLNAME,SITELOCATION,ZIP,COMPANYTYPE,HOMEBASED,ISSDTTM',
  read(row, n) {
    if (NOT_A_BUSINESS_PLACE.test(row.LICCATDESC || '')) return null;
    const dba = n.clean(row.DBANAME);
    const holder = n.clean(row.FULLNAME);
    const name = dba || holder;
    return {
      id: String(row.LICENSENO || '').trim(), name, type: row.LICCATDESC, city: 'Long Beach', zip: row.ZIP, since: day(row.ISSDTTM),
      street: String(row.SITELOCATION || '').trim(), home: row.HOMEBASED === 'Yes', permit: { types: [row.LICCATDESC] },
      individual: row.COMPANYTYPE === 'SOLE' ? underOwnName(name, holder) : false,
    };
  },
});

const sacramentoBiz = cityLicences('sacramento_biz', {
  where: "Current_License_Status='Active'",
  outFields: 'OBJECTID,Account_Number,Business_Name,Business_Description,Business_Start_Date,Current_Expire_Date,Location_Street_Number,Location_Direction,'
    + 'Location_Street_Name,Location_Street_Type,Location_Unit,Location_City,Location_State,Location_Zip_code,Primary_Phone_number',
  read(row, n) {
    if (NOT_A_BUSINESS_PLACE.test(row.Business_Description || '') || (row.Location_State && row.Location_State !== 'CA')) return null;
    // "ON FILE" stands where the city keeps an address back: a home.
    const home = /on file/i.test(`${row.Location_City} ${row.Location_Street_Name}`);
    const name = n.clean(row.Business_Name);
    return {
      id: String(row.Account_Number || '').trim(), name, type: String(row.Business_Description || '').trim(), home,
      city: home || !row.Location_City ? 'Sacramento' : row.Location_City, zip: n.zipcode(row.Location_Zip_code), phone: row.Primary_Phone_number,
      street: [row.Location_Street_Number, row.Location_Direction, row.Location_Street_Name, row.Location_Street_Type, row.Location_Unit].map((part) => n.clean(part)).filter(Boolean).join(' '),
      since: day(row.Business_Start_Date), expires: day(row.Current_Expire_Date), individual: looksLikePersonName(name),
    };
  },
});

const anaheimBiz = cityLicences('anaheim_biz', {
  where: "CASESTATUS IN ('Active','About to Expire')",
  outFields: 'OBJECTID,CASENUMBER,BUSINESSNAME,ADDRESS,DESCRIPTION,OPENDATE,EXPIRATIONDATE,OWNERSHIP,NAICSCODE',
  read(row, n) {
    const [street, cityLine = ''] = String(row.ADDRESS || '').split(/\r?\n/);
    const [, city, state, zip] = /^(.+?),?\s+([A-Z]{2})\s+(\d{5})/i.exec(cityLine.trim()) || [];
    if (state && state.toUpperCase() !== 'CA') return null;
    const name = n.clean(row.BUSINESSNAME);
    const [, naics, type] = /^(\d{6})\s+(.+)$/.exec(String(row.NAICSCODE || '').trim()) || [];
    // The city takes a home's address out of its public list.
    const home = !city;
    return {
      id: String(row.CASENUMBER || '').trim(), name, type, naics, home, city: city || 'Anaheim', zip, street,
      since: n.isoDate(row.OPENDATE), expires: n.isoDate(row.EXPIRATIONDATE), individual: /sole/i.test(row.OWNERSHIP || '') && looksLikePersonName(name),
    };
  },
});

// ── Iowa companies ───────────────────────────────────────────────────────────────────────────────────────────────────
const iaSos = {
  key: 'ia_sos',
  files: () => [{ role: 'active', name: 'ia-sos.zip', url: urlOf('ia_sos', 'active') }],
  async stage(ctx) {
    const { normalize: n } = ctx;
    const stream = await entryStream(ctx.file('active'), /\.csv$/i);
    if (!stream) throw new Error("Iowa's company file holds no CSV");
    const seen = new Set();
    for await (const row of ctx.csvRows(stream, {
      label: 'Iowa company file',
      columns: ['corpnumber', 'legalname', 'corporationtype', 'effectivedate', 'hoaddress1', 'hoaddress2', 'hocity', 'hostate', 'hozip', 'hocountry'],
    })) {
      const id = row.corpnumber.replace(/\s/g, '');
      const name = n.clean(row.legalname.replace(/^"\s*|\s*"$/g, ''));
      if (!id || !name || seen.has(id)) continue;
      // A company with its office in another state is on that state's list. No office given: it is Iowa's own, or unknown.
      if (row.hostate ? row.hostate.toUpperCase() !== 'IA' : /foreign/i.test(row.corporationtype) || /^(?!us)/i.test(row.hocountry || 'us')) continue;
      seen.add(id);
      const formed = n.isoDate(row.effectivedate);
      const kind = row.corporationtype.replace(/^\d+\s*-\s*/, '').replace(/^(REVISED )?(DOMESTIC|FOREIGN) /i, '');
      const more = await ctx.put({
        source_id: id,
        kind: 'registration',
        name,
        address: row.hoaddress1,
        address2: row.hoaddress2,
        city: row.hocity,
        state: 'IA',
        zipcode: row.hozip,
        status: 'ACTIVE',
        valid_from: formed,
        is_individual: false,
        identifiers: { state_entity_id: id },
        facts: { registration: { entity_type: /^(profit|professional)$/i.test(kind) ? 'Corporation' : entityKind(kind), ...(formed ? { formed } : {}), standing: 'ACTIVE' } },
        private_people: [],
      });
      if (!more) break;
    }
    ctx.rowsRead = seen.size;
  },
};

// ── Illinois companies ───────────────────────────────────────────────────────────────────────────────────────────────
// Four fixed-width files (ilsos.gov, "Procedures to access CORP data" and "LLC data"). The state gives a corporation's
// officers with their addresses but not its own, so a corporation comes with no address, and the officers are not read.
const IL_FILES = { corp_master: 'cdxallmst.zip', corp_names: 'cdxallnam.zip', llc_master: 'llcallmst.zip', llc_names: 'llcallnam.zip' };
const IL_LIVE = {
  corp: new Set(['00', '01', '13', '17']), // in good standing, reinstated, special act, agricultural cooperative
  llc: new Set(['00', '01']), // in good standing, reinstated
};

/** The rows of one file, checked against its own count, after its first line, which says the day it was made. */
async function* ilRows(ctx, role) {
  const stream = await entryStream(ctx.file(role), /\.txt$/i);
  if (!stream) throw new Error(`${IL_FILES[role]} holds no text file`);
  stream.setEncoding('latin1');
  let read = 0;
  let total = null;
  let rest = '';
  const take = (line) => {
    if (/^RUN DATE/.test(line)) {
      const [, y, m, d] = /(\d{4})(\d{2})(\d{2})/.exec(line) || [];
      const made = y ? `${y}-${m}-${d}` : null;
      // The oldest of the four says how old the list is.
      if (made && (!ctx.asOf || made < ctx.asOf)) ctx.asOf = made;
      return false;
    }
    if (/^END OF FILE/.test(line)) { total = Number((/=\s*(\d+)/.exec(line) || [])[1]); return false; }
    if (!/^\d{8}/.test(line)) return false;
    read += 1;
    return true;
  };
  for await (const chunk of stream) {
    const lines = (rest + chunk).split('\n');
    rest = lines.pop();
    for (const line of lines) if (take(line)) yield line.replace(/\r$/, '');
  }
  if (rest && take(rest)) yield rest.replace(/\r$/, '');
  if (total === null || Math.abs(total - read) > 2) throw new Error(`${IL_FILES[role]} is cut short: ${read} rows of ${total ?? 'an unknown number'}`);
}

const ilSos = {
  key: 'il_sos',
  /** What a person downloads and puts in the bucket's manual/il_sos/ (scripts/business-catalog/publish.cjs manual). */
  manualFiles: IL_FILES,
  files: () => Object.entries(IL_FILES).map(([role, name]) => ({ role, name })),
  async stage(ctx) {
    const { normalize: n } = ctx;
    for (const role of Object.keys(IL_FILES)) if (!ctx.file(role)) throw new Error(`Illinois needs ${IL_FILES[role]}`);
    const date = (text) => n.isoDate(text.replace(/^0+$/, ''));
    let kept = 0;
    for (const form of ['corp', 'llc']) {
      const live = new Map();
      for await (const line of ilRows(ctx, `${form}_master`)) {
        const at = (from, to) => line.slice(from - 1, to).trim();
        if (form === 'corp') {
          // Its own corporations, for profit (4) and not (5). One of another state (6) is on that state's list.
          if (ctx.scope.activeOnly && !IL_LIVE.corp.has(at(30, 31))) continue;
          if (!['4', '5'].includes(at(32, 32))) continue;
          live.set(at(1, 8), { formed: date(at(9, 16)), type: at(32, 32) === '5' ? 'Nonprofit corporation' : 'Corporation' });
        } else {
          if (ctx.scope.activeOnly && !IL_LIVE.llc.has(at(15, 16))) continue;
          const state = at(128, 129);
          if (state ? state !== 'IL' : at(42, 43) !== 'IL') continue;
          live.set(at(1, 8), { formed: date(at(25, 32)), type: 'LLC', street: at(44, 88), city: at(89, 118), zip: at(119, 127).slice(0, 5) });
        }
      }
      for await (const line of ilRows(ctx, `${form}_names`)) {
        const id = line.slice(0, 8);
        const item = live.get(id);
        const name = n.clean(line.slice(8));
        if (!item || !name) continue;
        live.delete(id);
        const more = await ctx.put({
          // The two registers number their companies separately.
          source_id: form === 'corp' ? `C${id}` : `L${id}`,
          kind: 'registration',
          name,
          address: item.street,
          city: item.city,
          state: 'IL',
          zipcode: item.zip,
          status: 'ACTIVE',
          valid_from: item.formed,
          source_updated_at: ctx.asOf,
          is_individual: false,
          identifiers: { state_entity_id: id },
          facts: { registration: { entity_type: item.type, ...(item.formed ? { formed: item.formed } : {}), standing: 'ACTIVE' } },
          private_people: [],
        });
        if (!more) return;
        kept += 1;
      }
    }
    ctx.rowsRead = kept;
  },
};

// ── Listed companies' headquarters ───────────────────────────────────────────────────────────────────────────────────
// Read from the repository's own list, which scripts/business-catalog/refresh-known-companies.cjs makes.
const secCompanies = {
  key: 'sec_companies',
  files: () => [],
  async stage(ctx) {
    const states = wanted(ctx.scope);
    let kept = 0;
    for await (const company of jsonLines(path.join(__dirname, '../../../data/known-companies.ndjson'))) {
      if (!company.cik || (states && !states.has(company.hq.state))) continue;
      const more = await ctx.put({
        source_id: `CIK${company.cik}`,
        kind: 'registration',
        name: company.legal,
        address: company.hq.street,
        address2: company.hq.street2,
        city: titleCase(company.hq.city),
        state: company.hq.state,
        zipcode: company.hq.zip,
        phone: company.phone,
        website_domain: company.domain || null,
        status: 'ACTIVE',
        is_individual: false,
        // What a listed company files as its business address is no home.
        is_home_like: false,
        identifiers: company.ein ? { ein: company.ein } : {},
        facts: { registration: { entity_type: 'Public company' } },
        private_people: [],
      });
      if (!more) break;
      kept += 1;
    }
    ctx.rowsRead = kept;
  },
};

module.exports = {
  dol_5500: dol5500,
  irs_ptin: irsPtin,
  va_sos: vaSos,
  va_dpor: vaDpor,
  ca_abc: caAbc,
  ca_cslb: caCslb,
  longbeach_biz: longbeachBiz,
  sacramento_biz: sacramentoBiz,
  anaheim_biz: anaheimBiz,
  ia_sos: iaSos,
  il_sos: ilSos,
  sec_companies: secCompanies,
};
