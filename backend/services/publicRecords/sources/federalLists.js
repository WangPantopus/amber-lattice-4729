'use strict';

/**
 * Wave 2C & Wave 3: Nationwide U.S. Federal Government Public Domain business registries (17 U.S.C. § 105, zero fees,
 * zero API keys) plus Public Domain food-inspection establishments:
 *
 *   fdic_banks     FDIC BankFind active insured institutions (4.2k) + branches (74k)
 *   ncua_cu        NCUA Call Report active federally insured credit unions (4.3k) + branches (22.8k, with phone & hours)
 *   usda_snap      USDA FNS SNAP active authorized retail grocers, markets & convenience stores (~247k)
 *   sec_adv        SEC IAPD Form ADV active SEC & State Registered Investment Adviser firms (~41k; legal substitute for FINRA)
 *   usda_fsis      USDA FSIS active meat, poultry & egg commercial establishments (~7.3k)
 *   cms_providers  CMS Provider Data Catalog institutional healthcare facilities (hospitals, nursing homes, home health, hospice, dialysis; ~46k)
 *   cms_clia       CMS CLIA active clinical laboratories, clinics, pharmacies & urgent care testing sites (~299k)
 *   cms_pos        CMS Provider of Services (iQIES) active Medicare/Medicaid certified healthcare facilities (~75k)
 *   king_health    King County, WA Public Domain food establishment inspections (~12.5k active food businesses)
 *
 * `permit` on a row: the publisher's own types for it, and its own point if it gives one. The catalog build decides from
 * them whether it may be a storefront on the map (config/publicRecordSources.js#pinFor); nothing else reads it.
 *
 * Privacy firewall: all sources here are commercial/institutional business entities (`is_individual: false`); no owner
 * names or emails are read or stored.
 */

const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const readline = require('node:readline');
const zlib = require('node:zlib');
const config = require('../../../config/publicRecordSources');
const { looksLikePersonName } = require('../normalize');

const titleCase = (text) => {
  const s = String(text || '').replace(/\s+/g, ' ').trim();
  if (!s) return null;
  if (s === s.toUpperCase() || s === s.toLowerCase()) {
    return s.toLowerCase().replace(/(?<![a-z]['’])\b([a-z])/g, (ch) => ch.toUpperCase())
      .replace(/\b(Llc|Llp|Lp|Pc|Na|N\.a\.|Fsb|Ssb|Usa|Us)\b/g, (w) => w.toUpperCase());
  }
  return s;
};

const domainOf = (raw) => {
  const s = String(raw || '').trim().toLowerCase();
  if (!s) return null;
  const m = /^(?:https?:\/\/)?(?:www\.)?([^/:?#\s]+)/.exec(s);
  const host = m ? m[1].replace(/\.$/, '') : '';
  return /^[a-z0-9.-]+\.[a-z]{2,}$/.test(host) ? host : null;
};

const stateSet = (scope) => (scope?.states && scope.states !== 'ALL' && Array.isArray(scope.states) && scope.states.length
  ? new Set(scope.states.map((s) => String(s).toUpperCase())) : null);

// ── 1. FDIC BankFind Active Insured Banks & Branches (~82k locations) ────────────────────────────────────────────────
const FDIC_INST_FIELDS = 'CERT,NAME,ADDRESS,CITY,STALP,ZIP,WEBADDR,ESTYMD,BKCLASS';
const FDIC_LOC_FIELDS = 'UNINUM,CERT,NAME,OFFNAME,ADDRESS,CITY,STALP,ZIP,MAINOFF,SERVTYPE,LATITUDE,LONGITUDE';

async function fetchFdicPages(baseUrl, filter, fields, dest) {
  const out = fs.createWriteStream(dest, { highWaterMark: 1 << 20 });
  const limit = 10000;
  for (let offset = 0; offset < 250000; offset += limit) {
    const params = new URLSearchParams({
      filters: filter,
      fields,
      limit: String(limit),
      offset: String(offset),
      format: 'json',
    });
    const res = await fetch(`${baseUrl}?${params.toString()}`, {
      headers: { 'User-Agent': 'PantopusCatalog/1.0' },
      signal: AbortSignal.timeout(45000),
    });
    if (!res.ok) throw new Error(`FDIC answered HTTP ${res.status} at offset ${offset}`);
    const json = await res.json();
    const rows = Array.isArray(json.data) ? json.data : [];
    if (!rows.length) break;
    for (const item of rows) {
      const d = item.data || item;
      if (!out.write(`${JSON.stringify(d)}\n`)) {
        await new Promise((resolve) => out.once('drain', resolve));
      }
    }
    if (rows.length < limit) break;
  }
  await new Promise((resolve, reject) => out.end((err) => (err ? reject(err) : resolve())));
}

const fdicBanks = {
  key: 'fdic_banks',
  files(scope) {
    const states = stateSet(scope);
    const stFilter = states ? ` AND STALP:(${[...states].map((s) => `"${s}"`).join(' OR ')})` : '';
    return [
      {
        role: 'institutions',
        name: 'fdic-institutions.ndjson',
        fetch: (dest) => fetchFdicPages(config.SOURCES.fdic_banks.files.institutions.url, `ACTIVE:1${stFilter}`, FDIC_INST_FIELDS, dest),
      },
      {
        role: 'locations',
        name: 'fdic-locations.ndjson',
        fetch: (dest) => fetchFdicPages(config.SOURCES.fdic_banks.files.locations.url, `(MAINOFF:0 OR MAINOFF:1)${stFilter}`, FDIC_LOC_FIELDS, dest),
      },
    ];
  },
  async stage(ctx) {
    const { normalize: n } = ctx;
    const wantedStates = stateSet(ctx.scope);
    const bankMeta = new Map();
    let kept = 0;
    const readLocations = () => readline.createInterface({ input: fs.createReadStream(ctx.file('locations'), { encoding: 'utf8' }), crlfDelay: Infinity });
    const officeOf = (row) => ({ types: [row.SERVTYPE], lat: row.LATITUDE, lng: row.LONGITUDE });
    const isMainOffice = (row) => Number(row.MAINOFF) === 1;

    // What the main offices are: the institutions file says neither their service type nor their point.
    const mainOffices = new Map();
    for await (const line of readLocations()) {
      const row = line ? JSON.parse(line) : null;
      if (row && isMainOffice(row)) mainOffices.set(String(row.CERT || '').trim(), { street: n.clean(row.ADDRESS), office: officeOf(row) });
    }

    // Main offices (institutions)
    const rlInst = readline.createInterface({ input: fs.createReadStream(ctx.file('institutions'), { encoding: 'utf8' }), crlfDelay: Infinity });
    for await (const line of rlInst) {
      if (!line) continue;
      const row = JSON.parse(line);
      const cert = String(row.CERT || '').trim();
      const name = n.clean(row.NAME);
      const st = n.state(row.STALP);
      if (!cert || !name || (wantedStates && (!st || !wantedStates.has(st)))) continue;
      const domain = domainOf(row.WEBADDR);
      const formed = n.isoDate(row.ESTYMD);
      bankMeta.set(cert, { domain, formed });
      const main = mainOffices.get(cert);
      const more = await ctx.put({
        source_id: `cert-${cert}`,
        kind: 'registration',
        name,
        permit: main && main.street && main.street.toLowerCase() === String(n.clean(row.ADDRESS)).toLowerCase() ? main.office : null,
        address: row.ADDRESS,
        city: titleCase(row.CITY),
        state: st,
        zipcode: row.ZIP,
        website_domain: domain,
        status: 'ACTIVE',
        valid_from: formed,
        is_individual: false,
        is_home_like: false,
        identifiers: { state_entity_id: `FDIC${cert}` },
        facts: { registration: { entity_type: 'FDIC-insured bank', ...(formed ? { formed } : {}) } },
        private_people: [],
      });
      if (!more) return;
      kept += 1;
    }

    // Active branches (locations)
    for await (const line of readLocations()) {
      if (!line) continue;
      const row = JSON.parse(line);
      if (isMainOffice(row)) continue;
      const uninum = String(row.UNINUM || '').trim();
      const cert = String(row.CERT || '').trim();
      const name = n.clean(row.NAME);
      const st = n.state(row.STALP);
      if (!uninum || !name || (wantedStates && (!st || !wantedStates.has(st)))) continue;
      const parent = bankMeta.get(cert);
      const more = await ctx.put({
        source_id: `branch-${uninum}`,
        kind: 'registration',
        name,
        permit: officeOf(row),
        address: row.ADDRESS,
        city: titleCase(row.CITY),
        state: st,
        zipcode: row.ZIP,
        website_domain: parent?.domain || null,
        status: 'ACTIVE',
        valid_from: parent?.formed || null,
        is_individual: false,
        is_home_like: false,
        identifiers: { licence: `FDIC${cert}-${uninum}` },
        facts: { registration: { entity_type: 'Bank branch' } },
        private_people: [],
      });
      if (!more) break;
      kept += 1;
    }
    ctx.rowsRead = kept;
  },
};

// ── 2. USDA FNS SNAP Active Retail Food Locations (~247k) ────────────────────────────────────────────────────────────
const SNAP_FIELDS = 'ObjectId,Record_ID,Store_Name,Store_Street_Address,Additonal_Address,City,State,Zip_Code,Store_Type,Latitude,Longitude';

const usdaSnap = {
  key: 'usda_snap',
  files(scope) {
    const states = stateSet(scope);
    const baseWhere = states
      ? `State IN (${[...states].map((s) => `'${s}'`).join(',')})`
      : '1=1';
    return [{
      role: 'retailers',
      name: 'usda-snap-retailers.ndjson',
      async fetch(dest) {
        const base = config.SOURCES.usda_snap.files.retailers.url;
        const out = fs.createWriteStream(dest, { highWaterMark: 1 << 20 });
        let lastOid = -1;
        for (let page = 0; page < 400; page += 1) {
          const where = `${baseWhere} AND ObjectId > ${lastOid}`;
          const params = new URLSearchParams({
            where,
            outFields: SNAP_FIELDS,
            orderByFields: 'ObjectId ASC',
            resultRecordCount: '1000',
            f: 'json',
          });
          let json = null;
          for (let attempt = 1; attempt <= 3; attempt += 1) {
            try {
              const res = await fetch(`${base}?${params.toString()}`, {
                headers: { 'User-Agent': 'PantopusCatalog/1.0' },
                signal: AbortSignal.timeout(30000),
              });
              if (!res.ok) throw new Error(`USDA SNAP HTTP ${res.status}`);
              json = await res.json();
              if (json.error) throw new Error(json.error.message || 'ArcGIS error');
              break;
            } catch (err) {
              if (attempt === 3) throw err;
              await new Promise((r) => setTimeout(r, 1000 * attempt));
            }
          }
          const features = Array.isArray(json?.features) ? json.features : [];
          if (!features.length) break;
          for (const f of features) {
            const a = f.attributes || {};
            if (typeof a.ObjectId === 'number' && a.ObjectId > lastOid) lastOid = a.ObjectId;
            if (!out.write(`${JSON.stringify(a)}\n`)) {
              await new Promise((resolve) => out.once('drain', resolve));
            }
          }
          if (features.length < 1000 && !json.exceededTransferLimit) break;
        }
        await new Promise((resolve, reject) => out.end((err) => (err ? reject(err) : resolve())));
      },
    }];
  },
  async stage(ctx) {
    const { normalize: n } = ctx;
    const wantedStates = stateSet(ctx.scope);
    let kept = 0;
    const rl = readline.createInterface({ input: fs.createReadStream(ctx.file('retailers'), { encoding: 'utf8' }), crlfDelay: Infinity });
    for await (const line of rl) {
      if (!line) continue;
      const row = JSON.parse(line);
      const id = String(row.Record_ID || row.ObjectId || '').trim();
      const name = n.clean(row.Store_Name);
      const st = n.state(row.State);
      if (!id || !name || (wantedStates && (!st || !wantedStates.has(st)))) continue;
      const storeType = titleCase(row.Store_Type) || 'Grocery store';
      const more = await ctx.put({
        source_id: id,
        kind: 'registration',
        name,
        permit: { types: [row.Store_Type], lat: row.Latitude, lng: row.Longitude },
        address: row.Store_Street_Address,
        address2: row.Additonal_Address,
        city: titleCase(row.City),
        state: st,
        zipcode: row.Zip_Code,
        status: 'ACTIVE',
        is_individual: false,
        is_home_like: /delivery|route|farmers/i.test(storeType) ? true : false,
        identifiers: { licence: `SNAP${id}` },
        facts: { registration: { entity_type: storeType } },
        private_people: [],
      });
      if (!more) break;
      kept += 1;
    }
    ctx.rowsRead = kept;
  },
};

// ── 3. SEC IAPD Form ADV Registered Investment Adviser Firms (~41k active, SEC + State) ──────────────────────────────
const xmlUnescape = (s) => String(s || '')
  .replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>')
  .replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&#(\d+);/g, (_, n) => String.fromCharCode(Number(n)));

function xmlAttr(tag, name) {
  const m = new RegExp(`\\b${name}="([^"]*)"`).exec(tag || '');
  return m ? xmlUnescape(m[1]).trim() : '';
}

async function fetchLatestSecFeed(prefix, dest) {
  const base = 'https://reports.adviserinfo.sec.gov/reports/CompilationReports';
  const now = Date.now();
  for (let daysBack = 0; daysBack <= 14; daysBack += 1) {
    const d = new Date(now - daysBack * 86400000);
    const mm = String(d.getUTCMonth() + 1).padStart(2, '0');
    const dd = String(d.getUTCDate()).padStart(2, '0');
    const yyyy = d.getUTCFullYear();
    const url = `${base}/${prefix}_${mm}_${dd}_${yyyy}.xml.gz`;
    const res = await fetch(url, {
      headers: { 'User-Agent': 'PantopusCatalog/1.0 (https://pantopus.com)' },
      signal: AbortSignal.timeout(45000),
    });
    if (res.status === 404) continue;
    // A day whose file isn't published yet answers 403 with the file store's AccessDenied XML, not 404: try the day
    // before. Any other 403 (a block page) still stops here.
    if (res.status === 403) {
      const body = await res.text().catch(() => '');
      if (/<Code>(AccessDenied|NoSuchKey)<\/Code>/.test(body)) continue;
    }
    if (!res.ok) throw new Error(`SEC IAPD ${prefix} HTTP ${res.status}`);
    const buf = Buffer.from(await res.arrayBuffer());
    fs.writeFileSync(dest, buf);
    return;
  }
  throw new Error(`SEC IAPD ${prefix} not found in the past 14 days`);
}

function parseSecXmlBuffer(gzPath) {
  const xml = zlib.gunzipSync(fs.readFileSync(gzPath)).toString('latin1');
  const firms = [];
  const parts = xml.split('<Firm>');
  for (let i = 1; i < parts.length; i += 1) {
    const block = parts[i];
    const info = (/<Info\s+([^>]+)\/>/.exec(block) || [])[1] || '';
    const main = (/<MainAddr\s+([^>]+)\/>/.exec(block) || [])[1] || '';
    const rgstn = (/<Rgstn\s+([^>]+)\/>/.exec(block) || [])[1] || '';
    const web = (/<WebAddr>([^<]+)<\/WebAddr>/.exec(block) || [])[1] || '';
    const crd = xmlAttr(info, 'FirmCrdNb');
    if (!crd) continue;
    const country = xmlAttr(main, 'Cntry');
    if (country && !/^(united states|us|usa)$/i.test(country)) continue;
    const status = xmlAttr(rgstn, 'St') || 'ACTIVE';
    firms.push({
      crd,
      secNb: xmlAttr(info, 'SECNb'),
      busNm: xmlAttr(info, 'BusNm'),
      legalNm: xmlAttr(info, 'LegalNm'),
      strt1: xmlAttr(main, 'Strt1'),
      strt2: xmlAttr(main, 'Strt2'),
      city: xmlAttr(main, 'City'),
      state: xmlAttr(main, 'State'),
      zip: xmlAttr(main, 'PostlCd'),
      phone: xmlAttr(main, 'PhNb'),
      status,
      regDate: xmlAttr(rgstn, 'Dt'),
      website: xmlUnescape(web).trim(),
    });
  }
  return firms;
}

const secAdv = {
  key: 'sec_adv',
  files: () => [
    { role: 'sec_firms', name: 'sec-adv-sec.xml.gz', fetch: (dest) => fetchLatestSecFeed('IA_FIRM_SEC_Feed', dest) },
    { role: 'state_firms', name: 'sec-adv-state.xml.gz', fetch: (dest) => fetchLatestSecFeed('IA_FIRM_STATE_Feed', dest) },
  ],
  async stage(ctx) {
    const { normalize: n } = ctx;
    const wantedStates = stateSet(ctx.scope);
    const seen = new Set();
    let kept = 0;
    for (const role of ['sec_firms', 'state_firms']) {
      const f = ctx.file(role);
      if (!f) continue;
      for (const row of parseSecXmlBuffer(f)) {
        if (seen.has(row.crd)) continue;
        seen.add(row.crd);
        if (ctx.scope.activeOnly && row.status && !/^(active|approved|registered|era)/i.test(row.status)) continue;
        const st = n.state(row.state);
        if (!st || (wantedStates && !wantedStates.has(st))) continue;
        const name = n.clean(row.busNm) || n.clean(row.legalNm);
        if (!name) continue;
        const formed = n.isoDate(row.regDate);
        const more = await ctx.put({
          source_id: row.crd,
          kind: 'registration',
          name,
          address: row.strt1,
          address2: row.strt2,
          city: titleCase(row.city),
          state: st,
          zipcode: row.zip,
          phone: row.phone,
          website_domain: domainOf(row.website),
          status: 'ACTIVE',
          valid_from: formed,
          is_individual: false,
          identifiers: {
            licence: `CRD${row.crd}`,
            ...(row.secNb ? { state_entity_id: row.secNb } : {}),
          },
          facts: { registration: { entity_type: 'Registered investment adviser', ...(formed ? { formed } : {}) } },
          private_people: [],
        });
        if (!more) return;
        kept += 1;
      }
    }
    ctx.rowsRead = kept;
  },
};

// ── 4. USDA FSIS Meat, Poultry & Egg Commercial Establishments (~7.3k) ───────────────────────────────────────────────
const usdaFsis = {
  key: 'usda_fsis',
  files: () => [{
    role: 'directory',
    name: 'usda-fsis-directory.csv',
    url: config.SOURCES.usda_fsis.files.directory.url,
  }],
  async stage(ctx) {
    const { normalize: n } = ctx;
    const wantedStates = stateSet(ctx.scope);
    let kept = 0;
    for await (const row of ctx.csvRows(ctx.file('directory'), {
      label: 'USDA FSIS directory',
      columns: ['establishmentnumber', 'establishmentname', 'street', 'city', 'state', 'zip', 'phone', 'grantdate', 'activities', 'dbas'],
      optional: ['establishmentid'],
    })) {
      const id = (row.establishmentnumber || row.establishmentid || '').replace(/\s/g, '');
      const st = n.state(row.state);
      const name = n.clean(row.establishmentname);
      if (!id || !name || !st || (wantedStates && !wantedStates.has(st))) continue;
      const formed = n.isoDate(row.grantdate);
      const more = await ctx.put({
        source_id: id,
        kind: 'registration',
        name,
        address: row.street,
        city: titleCase(row.city),
        state: st,
        zipcode: row.zip,
        phone: row.phone,
        status: 'ACTIVE',
        valid_from: formed,
        is_individual: false,
        is_home_like: false,
        identifiers: { licence: id },
        facts: { registration: { entity_type: 'USDA food establishment', ...(formed ? { formed } : {}) } },
        private_people: [],
      });
      if (!more) break;
      kept += 1;
    }
    ctx.rowsRead = kept;
  },
};

// ── 5. CMS Provider Data Catalog Institutional Healthcare Facilities (~45k) ──────────────────────────────────────────
const CMS_FEEDS = [
  { role: 'hospitals', id: 'xubh-q36u', label: 'Hospital', idCol: 'facilityid', nameCol: 'facilityname', addrCol: 'address', typeCol: 'hospitaltype' },
  { role: 'nursing_homes', id: '4pq5-n9py', label: 'Nursing home', idCol: 'cmscertificationnumberccn', nameCol: 'providername', addrCol: 'provideraddress' },
  { role: 'home_health', id: '6jpm-sxkc', label: 'Home health agency', idCol: 'cmscertificationnumberccn', nameCol: 'providername', addrCol: 'address' },
  { role: 'hospice', id: 'yc9t-dgbk', label: 'Hospice', idCol: 'cmscertificationnumberccn', nameCol: 'facilityname', addrCol: 'addressline1', addr2Col: 'addressline2' },
  { role: 'dialysis', id: '23ew-n7w9', label: 'Dialysis facility', idCol: 'cmscertificationnumberccn', nameCol: 'facilityname', addrCol: 'addressline1', addr2Col: 'addressline2' },
];

const cmsProviders = {
  key: 'cms_providers',
  files: () => CMS_FEEDS.map((f) => ({
    role: f.role,
    name: `cms-${f.role}.csv`,
    url: `https://data.cms.gov/provider-data/api/1/datastore/query/${f.id}/0/download?format=csv`,
  })),
  async stage(ctx) {
    const { normalize: n } = ctx;
    const wantedStates = stateSet(ctx.scope);
    const seen = new Set();
    let kept = 0;
    for (const feed of CMS_FEEDS) {
      const filePath = ctx.file(feed.role);
      if (!filePath) continue;
      const optional = ['telephonenumber'];
      if (feed.addr2Col) optional.push(feed.addr2Col);
      if (feed.typeCol) optional.push(feed.typeCol);
      for await (const row of ctx.csvRows(filePath, {
        label: `CMS ${feed.role}`,
        columns: [feed.idCol, feed.nameCol, feed.addrCol, 'citytown', 'state', 'zipcode'],
        optional,
      })) {
        const ccn = String(row[feed.idCol] || '').replace(/\s/g, '');
        const key = `${feed.role}:${ccn}`;
        if (!ccn || seen.has(key)) continue;
        seen.add(key);
        const st = n.state(row.state);
        const name = n.clean(row[feed.nameCol]);
        if (!name || !st || (wantedStates && !wantedStates.has(st))) continue;
        const more = await ctx.put({
          source_id: key,
          kind: 'health_credential',
          name: titleCase(name) || name,
          address: row[feed.addrCol],
          address2: feed.addr2Col ? row[feed.addr2Col] : null,
          city: titleCase(row.citytown),
          state: st,
          zipcode: row.zipcode,
          phone: row.telephonenumber,
          status: 'ACTIVE',
          is_individual: false,
          is_home_like: false,
          identifiers: { licence: `CCN${ccn}` },
          facts: { health: { credential: titleCase(feed.typeCol ? row[feed.typeCol] : null) || feed.label } },
          private_people: [],
        });
        if (!more) return;
        kept += 1;
      }
    }
    ctx.rowsRead = kept;
  },
};

// ── 6. NCUA Credit Unions & Branches (~4.3k credit unions + ~22.8k branches, with phone & hours) ─────────────────────
async function fetchLatestNcuaZip(dest) {
  const pageUrl = 'https://ncua.gov/analysis/credit-union-corporate-call-report-data/quarterly-data';
  const urls = [];
  try {
    const res = await fetch(pageUrl, {
      headers: { 'User-Agent': 'PantopusCatalog/1.0' },
      signal: AbortSignal.timeout(20000),
    });
    if (res.ok) {
      const html = await res.text();
      const found = [...new Set([...html.matchAll(/call-report-data-(\d{4})-(\d{2})\.zip/g)].map((m) => m[0]))]
        .sort()
        .reverse();
      for (const name of found.slice(0, 4)) {
        urls.push(`https://ncua.gov/files/publications/analysis/${name}`);
      }
    }
  } catch { /* fall back to recent quarter candidates */ }
  const year = new Date().getUTCFullYear();
  for (const y of [year, year - 1]) {
    for (const q of ['12', '09', '06', '03']) {
      const u = `https://ncua.gov/files/publications/analysis/call-report-data-${y}-${q}.zip`;
      if (!urls.includes(u)) urls.push(u);
    }
  }
  for (const url of urls) {
    const res = await fetch(url, {
      headers: { 'User-Agent': 'PantopusCatalog/1.0' },
      signal: AbortSignal.timeout(60000),
    });
    if (res.status === 404) continue;
    if (!res.ok) continue;
    const buf = Buffer.from(await res.arrayBuffer());
    if (buf.length > 100000 && buf[0] === 0x50 && buf[1] === 0x4b) {
      fs.writeFileSync(dest, buf);
      return;
    }
  }
  throw new Error('Could not download latest NCUA quarterly call-report zip');
}

/**
 * What members call a credit union. The file leaves "Credit Union" off ("ONPOINT COMMUNITY"), and one better known by
 * another name (BECU, Maps Credit Union) lists it among its trade names, beside its mortgage and investment businesses.
 */
function creditUnionName(filed, tradeNames = []) {
  const name = String(filed || '').replace(/,\s*A$/i, '').replace(/\bCU\b/i, 'CREDIT UNION').trim();
  if (!name) return null;
  const full = /\b(credit union|fcu)\b/i.test(name) ? name : `${name} CREDIT UNION`;
  const letters = full.split(/[^A-Za-z0-9]+/).filter((word) => word && !/^(and|of|the)$/i.test(word));
  const initials = letters.map((word) => word[0]).join('').toUpperCase();
  const known = tradeNames.map((trade) => String(trade || '').trim());
  const best = known.find((trade) => trade.toUpperCase() === initials)
    || known.find((trade) => /\bcredit union$/i.test(trade)
      && (trade.toUpperCase().startsWith(letters[0].toUpperCase()) || (known.length === 1 && trade[0].toUpperCase() === initials[0])));
  return best || titleCase(full);
}

// A branch by name only: the staff's offices, not a counter.
const NOT_A_BRANCH = /\b(admin\w*|operations?|corporate|head\s?quarters?|hq|call center|contact center|data center|training|warehouse|mortgage|loan center|annex|back office|support center)\b/i;

const ncuaCu = {
  key: 'ncua_cu',
  files: () => [{
    role: 'call_report',
    name: 'ncua-call-report.zip',
    fetch: fetchLatestNcuaZip,
  }],
  async stage(ctx) {
    const { normalize: n } = ctx;
    const wantedStates = stateSet(ctx.scope);
    const zipPath = ctx.file('call_report');
    const extractDir = path.join(path.dirname(zipPath), 'ncua-extracted');
    fs.mkdirSync(extractDir, { recursive: true });
    execFileSync('unzip', ['-oq', zipPath, 'FOICU.txt', 'Credit Union Branch Information.txt', 'TradeNames.txt', '-d', extractDir]);

    const tradeNames = new Map();
    for await (const row of ctx.csvRows(path.join(extractDir, 'TradeNames.txt'), {
      label: 'NCUA TradeNames.txt',
      columns: ['cunumber', 'tradename'],
    })) {
      const cuNum = String(row.cunumber || '').trim();
      if (!tradeNames.has(cuNum)) tradeNames.set(cuNum, []);
      tradeNames.get(cuNum).push(row.tradename);
    }

    const cuMeta = new Map();
    const foicuPath = path.join(extractDir, 'FOICU.txt');
    const branchPath = path.join(extractDir, 'Credit Union Branch Information.txt');
    let kept = 0;

    if (fs.existsSync(foicuPath)) {
      for await (const row of ctx.csvRows(foicuPath, {
        label: 'NCUA FOICU.txt',
        columns: ['cunumber', 'cuname', 'street', 'city', 'state', 'zipcode'],
        optional: ['yearopened'],
      })) {
        const cuNum = String(row.cunumber || '').trim();
        const name = creditUnionName(row.cuname, tradeNames.get(cuNum));
        const yearOpened = /^\d{4}$/.test(String(row.yearopened || '').trim()) ? `${String(row.yearopened).trim()}-01-01` : null;
        if (cuNum && name) cuMeta.set(cuNum, { name, formed: yearOpened });
      }
    }

    const seenCuWithMain = new Set();
    if (fs.existsSync(branchPath)) {
      for await (const row of ctx.csvRows(branchPath, {
        label: 'NCUA Credit Union Branch Information.txt',
        columns: ['cunumber', 'siteid', 'cuname', 'sitename', 'sitetypename', 'mainoffice',
          'physicaladdressline1', 'physicaladdresscity', 'physicaladdressstatecode', 'physicaladdresspostalcode'],
        optional: ['physicaladdressline2', 'phonenumber', 'hoursofoperation', 'physicaladdresscountry'],
      })) {
        const country = String(row.physicaladdresscountry || '').trim();
        if (country && !/^(united states|us|usa)$/i.test(country)) continue;
        const cuNum = String(row.cunumber || '').trim();
        const siteId = String(row.siteid || '').trim();
        const st = n.state(row.physicaladdressstatecode);
        if (!cuNum || !siteId || !st || (wantedStates && !wantedStates.has(st))) continue;
        const meta = cuMeta.get(cuNum);
        const name = meta?.name || creditUnionName(row.cuname, tradeNames.get(cuNum));
        if (!name) continue;
        const isMain = /^yes$/i.test(String(row.mainoffice || '').trim());
        if (isMain) seenCuWithMain.add(cuNum);
        const formed = meta?.formed || null;
        const more = await ctx.put({
          source_id: `site-${siteId}`,
          kind: 'registration',
          name,
          permit: NOT_A_BRANCH.test(row.sitename) ? null : { types: [row.sitetypename] },
          address: row.physicaladdressline1,
          address2: row.physicaladdressline2,
          city: titleCase(row.physicaladdresscity),
          state: st,
          zipcode: row.physicaladdresspostalcode,
          phone: row.phonenumber,
          status: 'ACTIVE',
          valid_from: formed,
          is_individual: false,
          is_home_like: false,
          identifiers: {
            licence: `NCUA${cuNum}-${siteId}`,
            ...(isMain ? { state_entity_id: `NCUA${cuNum}` } : {}),
          },
          facts: {
            registration: {
              entity_type: isMain ? 'Credit union' : 'Credit union branch',
              ...(formed ? { formed } : {}),
            },
          },
          private_people: [],
        });
        if (!more) return;
        kept += 1;
      }
    }

    // Fallback for credit unions that had no main-office row in the branch file.
    if (fs.existsSync(foicuPath)) {
      for await (const row of ctx.csvRows(foicuPath, {
        label: 'NCUA FOICU.txt',
        columns: ['cunumber', 'cuname', 'street', 'city', 'state', 'zipcode'],
        optional: ['yearopened'],
      })) {
        const cuNum = String(row.cunumber || '').trim();
        if (!cuNum || seenCuWithMain.has(cuNum)) continue;
        const st = n.state(row.state);
        const name = creditUnionName(row.cuname, tradeNames.get(cuNum));
        if (!name || !st || (wantedStates && !wantedStates.has(st))) continue;
        const formed = /^\d{4}$/.test(String(row.yearopened || '').trim()) ? `${String(row.yearopened).trim()}-01-01` : null;
        const more = await ctx.put({
          source_id: `cu-${cuNum}`,
          kind: 'registration',
          name,
          address: row.street,
          city: titleCase(row.city),
          state: st,
          zipcode: row.zipcode,
          status: 'ACTIVE',
          valid_from: formed,
          is_individual: false,
          is_home_like: false,
          identifiers: { state_entity_id: `NCUA${cuNum}` },
          facts: { registration: { entity_type: 'Credit union', ...(formed ? { formed } : {}) } },
          private_people: [],
        });
        if (!more) return;
        kept += 1;
      }
    }
    ctx.rowsRead = kept;
  },
};

// ── 6B. CMS CLIA Labs (~299k active) & CMS Provider of Services iQIES (~75k active) via data.cms.gov/data.json ───────
let cmsCatalogPromise = null;
function fetchCmsDataJson() {
  if (!cmsCatalogPromise) {
    cmsCatalogPromise = fetch('https://data.cms.gov/data.json', {
      headers: { 'User-Agent': 'PantopusPublicRecords/1.0' },
      signal: AbortSignal.timeout(30000),
    }).then((res) => {
      if (!res.ok) throw new Error(`CMS data.json HTTP ${res.status}`);
      return res.json();
    });
  }
  return cmsCatalogPromise;
}

async function fetchLatestCmsDataJsonCsv(titleRe, dest) {
  const catalog = await fetchCmsDataJson();
  const candidates = (catalog.dataset || [])
    .filter((d) => titleRe.test(String(d.title || '')))
    .map((d) => {
      const dist = (d.distribution || []).find((x) => /csv/i.test(x.mediaType || x.downloadURL || '') && x.downloadURL);
      return dist ? { modified: String(d.modified || ''), url: dist.downloadURL } : null;
    })
    .filter(Boolean)
    .sort((a, b) => b.modified.localeCompare(a.modified));
  if (!candidates.length) throw new Error(`CMS data.json missing dataset matching ${titleRe}`);
  const res = await fetch(candidates[0].url, {
    headers: { 'User-Agent': 'PantopusPublicRecords/1.0' },
    signal: AbortSignal.timeout(180000),
  });
  if (!res.ok) throw new Error(`CMS CSV HTTP ${res.status}`);
  const out = fs.createWriteStream(dest, { highWaterMark: 1 << 20 });
  const reader = res.body.getReader();
  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    if (!out.write(value)) await new Promise((resolve) => out.once('drain', resolve));
  }
  await new Promise((resolve, reject) => out.end((err) => (err ? reject(err) : resolve())));
}

const CMS_POS_TYPES = {
  '01': 'Hospital', '02': 'Skilled nursing facility', '03': 'Skilled nursing facility', '04': 'Nursing facility',
  '05': 'Home health agency', '06': 'Psychiatric residential treatment', '07': 'Portable X-ray supplier',
  '08': 'Outpatient physical therapy', '09': 'Dialysis facility', '10': 'Nursing facility',
  '11': 'Intermediate care facility', '12': 'Rural health clinic', '14': 'Comprehensive outpatient rehab',
  '15': 'Ambulatory surgical center', '16': 'Hospice', '17': 'Organ procurement organization',
  '19': 'Community mental health center', '21': 'Federally qualified health center', '22': 'Clinical laboratory',
};

function makeCmsPosReader(key, titleRe, fileName, defaultLabel, idPrefix) {
  return {
    key,
    files: () => [{
      role: 'pos',
      name: fileName,
      fetch: (dest) => fetchLatestCmsDataJsonCsv(titleRe, dest),
    }],
    async stage(ctx) {
      const { normalize: n } = ctx;
      const wantedStates = stateSet(ctx.scope);
      const seen = new Set();
      let kept = 0;
      for await (const row of ctx.csvRows(ctx.file('pos'), {
        label: `CMS ${key}`,
        columns: ['prvdrnum', 'facname', 'stadr', 'cityname', 'statecd', 'zipcd', 'pgmtrmntncd'],
        optional: ['phnenum', 'orgnlprtcptndt', 'prvdrctgrycd', 'prvdrtypeid', 'addtnlstadr'],
      })) {
        if (ctx.scope.activeOnly && String(row.pgmtrmntncd || '').trim() !== '00') continue;
        const id = String(row.prvdrnum || '').replace(/\s/g, '');
        const st = n.state(row.statecd);
        const name = n.clean(row.facname);
        if (!id || !name || !st || seen.has(id) || (wantedStates && !wantedStates.has(st))) continue;
        seen.add(id);
        const typeCode = String(row.prvdrctgrycd || row.prvdrtypeid || '').trim().padStart(2, '0');
        const label = CMS_POS_TYPES[typeCode] || defaultLabel;
        const formed = n.isoDate(row.orgnlprtcptndt);
        const more = await ctx.put({
          source_id: id,
          kind: 'health_credential',
          name: titleCase(name) || name,
          address: row.stadr,
          address2: row.addtnlstadr || null,
          city: titleCase(row.cityname),
          state: st,
          zipcode: row.zipcd,
          phone: row.phnenum,
          status: 'ACTIVE',
          valid_from: formed,
          is_individual: false,
          is_home_like: false,
          identifiers: { licence: `${idPrefix}${id}` },
          facts: { health: { credential: label } },
          private_people: [],
        });
        if (!more) break;
        kept += 1;
      }
      ctx.rowsRead = kept;
    },
  };
}

const cmsClia = makeCmsPosReader(
  'cms_clia',
  /^Provider of Services File - Clinical Laboratories/i,
  'cms-clia.csv',
  'Clinical laboratory',
  'CLIA',
);

const cmsPos = makeCmsPosReader(
  'cms_pos',
  /^Provider of Services File - Internet Quality Improvement/i,
  'cms-pos-iqies.csv',
  'Healthcare facility',
  'CCN',
);

// ── 7. King County, WA Food Establishment Inspections (Wave 3 Public Domain pilot, ~12.5k active food places) ────────
const kingHealth = {
  key: 'king_health',
  files: () => [{
    role: 'inspections',
    name: 'king-county-food-inspections.csv',
    url: config.SOURCES.king_health.files.inspections.url,
  }],
  async stage(ctx) {
    const { normalize: n } = ctx;
    // Keep establishments inspected within the past 3 years so long-closed venues do not inflate active counts.
    const cutoff = new Date(Date.now() - 3 * 365 * 86400000).toISOString().slice(0, 10);
    const today = new Date().toISOString().slice(0, 10);
    // Deduplicate inspection log to the single most recent inspection per food establishment.
    const latest = new Map();
    for await (const row of ctx.csvRows(ctx.file('inspections'), {
      label: 'King County Food Inspections file',
      columns: ['name', 'programidentifier', 'inspectiondate', 'address', 'city', 'zipcode',
        'inspectionscore', 'inspectionresult', 'inspectionclosedbusiness', 'businessid'],
      optional: ['grade', 'seatingrange', 'classification'],
    })) {
      const id = (row.businessid || row.programidentifier || '').replace(/\s/g, '');
      const name = n.clean(row.name);
      if (!id || !name) continue;
      const date = n.isoDate(row.inspectiondate) || '';
      if (date > today) continue; // a typing mistake in the county's log
      const prev = latest.get(id);
      if (!prev || date >= prev.date) {
        latest.set(id, {
          id,
          name,
          date,
          address: row.address,
          city: row.city,
          zipcode: row.zipcode,
          score: row.inspectionscore,
          result: row.inspectionresult,
          closed: /^(true|yes|1)$/i.test(String(row.inspectionclosedbusiness || '').trim()),
          grade: row.grade,
          classification: row.classification,
        });
      }
    }
    let kept = 0;
    for (const item of latest.values()) {
      if (ctx.scope.activeOnly && (item.closed || (item.date && item.date < cutoff))) continue;
      const more = await ctx.put({
        source_id: item.id,
        kind: 'registration',
        name: titleCase(item.name) || item.name,
        permit: { types: [item.classification] },
        address: item.address,
        city: titleCase(item.city),
        state: 'WA',
        zipcode: item.zipcode,
        status: item.closed ? 'CLOSED' : 'ACTIVE',
        source_updated_at: item.date || null,
        is_individual: false,
        is_home_like: false,
        identifiers: { licence: item.id },
        facts: {
          registration: { entity_type: 'Food establishment' },
          ...(item.date ? { inspection: { last_date: item.date, result: n.clean(item.result) || undefined } } : {}),
        },
        private_people: [],
      });
      if (!more) break;
      kept += 1;
    }
    ctx.rowsRead = kept;
  },
};

// ── 8. U.S. Small Business Administration 7(a) & 504 Active/Recent Borrowers (17 U.S.C. § 105, nationwide) ───────────
let sbaCatalogPromise = null;
function fetchSbaDataJson() {
  if (!sbaCatalogPromise) {
    sbaCatalogPromise = fetch('https://data.sba.gov/data.json', {
      headers: { 'User-Agent': 'PantopusCatalog/1.0' },
      signal: AbortSignal.timeout(30000),
    }).then((res) => {
      if (!res.ok) throw new Error(`SBA data.json HTTP ${res.status}`);
      return res.json();
    });
  }
  return sbaCatalogPromise;
}

async function fetchLatestSbaCsv(distRe, dest) {
  const catalog = await fetchSbaDataJson();
  const ds = (catalog.dataset || []).find((d) => /7\(a\)\s*&\s*504\s+FOIA/i.test(String(d.title || '')));
  if (!ds) throw new Error('SBA data.json missing 7(a) & 504 FOIA dataset');
  const dist = (ds.distribution || []).find((x) => {
    const u = String(x.downloadURL || x.accessURL || '');
    const t = String(x.title || '');
    return /\.csv$/i.test(u) && (distRe.test(u) || distRe.test(t));
  });
  if (!dist) throw new Error(`SBA 7(a) & 504 FOIA missing CSV matching ${distRe}`);
  const url = dist.downloadURL || dist.accessURL;
  const res = await fetch(url, {
    headers: { 'User-Agent': 'PantopusCatalog/1.0' },
    signal: AbortSignal.timeout(300000),
  });
  if (!res.ok || !res.body) throw new Error(`SBA CSV HTTP ${res.status}`);
  const out = fs.createWriteStream(dest, { highWaterMark: 1 << 20 });
  const reader = res.body.getReader();
  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    if (!out.write(value)) await new Promise((resolve) => out.once('drain', resolve));
  }
  await new Promise((resolve, reject) => out.end((err) => (err ? reject(err) : resolve())));
}

const sbaLoans = {
  key: 'sba_loans',
  files: () => [
    { role: 'loans_7a', name: 'sba-7a-2020-present.csv', fetch: (dest) => fetchLatestSbaCsv(/7a.*FY2020.*Present/i, dest) },
    { role: 'loans_7a_older', name: 'sba-7a-2010-2019.csv', fetch: (dest) => fetchLatestSbaCsv(/7a.*FY2010.*FY2019/i, dest) },
    { role: 'loans_504', name: 'sba-504-2010-present.csv', fetch: (dest) => fetchLatestSbaCsv(/504.*FY2010.*Present/i, dest) },
  ],
  async stage(ctx) {
    const { normalize: n } = ctx;
    const wantedStates = stateSet(ctx.scope);
    const seenBiz = new Set();
    let kept = 0;
    for (const [role, prog] of [['loans_7a', '7A'], ['loans_504', '504'], ['loans_7a_older', '7A']]) {
      const filePath = ctx.file(role);
      if (!filePath) continue;
      for await (const row of ctx.csvRows(filePath, {
        label: `SBA ${prog} FOIA`,
        columns: ['borrname', 'borrstreet', 'borrcity', 'borrstate', 'borrzip', 'loanstatus', 'approvalfy'],
        optional: ['approvaldate', 'naicscode', 'naicsdescription', 'businesstype'],
      })) {
        const status = String(row.loanstatus || '').replace(/\s+/g, '').toUpperCase();
        // Keep active SBA loans (EXEMPT) plus recent FY2020+ paid-in-full loans; skip charged-off, cancelled, and old loans.
        const fy = Number(row.approvalfy) || 0;
        const activeOrRecent = status === 'EXEMPT' || (status === 'PIF' && fy >= 2020);
        if (ctx.scope.activeOnly && !activeOrRecent) continue;
        const st = n.state(row.borrstate);
        if (!st || (wantedStates && !wantedStates.has(st))) continue;
        const name = n.clean(row.borrname);
        if (!name) continue;
        const zip = n.zipcode(row.borrzip);
        // The file numbers no borrower: its LocationID is the lender's. The id has to come from the business itself, or the
        // next quarter's file gives it, and the Pantopus id that follows it, to another business.
        const key = `${n.nameFolded(name)}|${st}|${zip || ''}`;
        if (seenBiz.has(key)) continue;
        seenBiz.add(key);
        const id = `SBA${crypto.createHash('sha1').update(key).digest('hex').slice(0, 16).toUpperCase()}`;
        const isSole = /individual|sole/i.test(String(row.businesstype || ''));
        const individual = isSole && looksLikePersonName(name);
        const formed = n.isoDate(row.approvaldate);
        const naics = n.clean(row.naicscode);
        const desc = titleCase(row.naicsdescription);
        const more = await ctx.put({
          source_id: id,
          kind: 'registration',
          name: titleCase(name) || name,
          address: row.borrstreet,
          city: titleCase(row.borrcity),
          state: st,
          zipcode: zip,
          status: 'ACTIVE',
          valid_from: formed,
          is_individual: individual,
          is_home_like: individual || undefined,
          individual_credential: false,
          identifiers: {},
          facts: {
            registration: {
              entity_type: desc || 'Small business',
              ...(formed ? { formed } : {}),
              ...(naics ? { naics } : {}),
            },
          },
          private_people: [],
        });
        if (!more) return;
        kept += 1;
      }
    }
    ctx.rowsRead = kept;
  },
};

module.exports = {
  fdic_banks: fdicBanks,
  ncua_cu: ncuaCu,
  usda_snap: usdaSnap,
  sec_adv: secAdv,
  usda_fsis: usdaFsis,
  cms_providers: cmsProviders,
  cms_clia: cmsClia,
  cms_pos: cmsPos,
  king_health: kingHealth,
  sba_loans: sbaLoans,
};
