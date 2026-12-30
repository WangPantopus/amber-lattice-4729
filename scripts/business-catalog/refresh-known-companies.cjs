#!/usr/bin/env node
'use strict';
// Makes backend/data/known-companies.ndjson: companies people know by name, with where their headquarters is, so a search
// for "Tesla" or "Meta" starts with the company itself (lib/headquarters.cjs, backend/services/businessCatalog).
//
//   node scripts/business-catalog/refresh-known-companies.cjs [--out <file>]
//
// Run by hand every few months and commit what it writes: companies seldom move, and the monthly build then never waits for
// Wikidata. Two sources, both free of rights:
//   - SEC (public domain, a federal work): the companies listed on Nasdaq, the NYSE and Cboe with a business address in the
//     United States, from the last two quarters' Financial Statement Data Sets. No fund, trust or blank-check shell.
//   - Wikidata (CC0): United States companies in the order of how many pages point at them, for the name people use
//     ("Google", "OpenAI"), other names, the website and the place of the headquarters.
// `weight` is in how many languages Wikipedia writes about it: of two companies with one name, the better known comes first.
// No person is read or written.

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { entryStream } = require('../../backend/services/publicRecords/zip');
const { downloadToFile } = require('../../backend/services/publicRecords/download');
const { fold } = require('../../backend/services/businessCatalog/format');

const USER_AGENT = 'PantopusBot/1.0 (public records loader)';
const OUT = path.join(__dirname, '../../backend/data/known-companies.ndjson');
const MOST_FROM_WIKIDATA = 9500; // of each of the three questions; its search goes no further than 10,000
// Companies Wikidata files as a website or without a headquarters' question above, read by hand: LinkedIn, Instagram.
const ALSO_READ = ['Q213660', 'Q209330'];
// Everyday words, alone, are a search for what is around ("coffee", "pool"), not for Coffee Holding Co or Pool Corp.
const EVERYDAY = new Set(('angel arc athletic ball banner bark berg beyond bill blur buckle case celebrity city coffee constellation crane'
  + ' crystal eastern enhanced exponent framework freedom frog fruit future graham graphics gray guardian harmonic hub'
  + ' imagine insider interface international investor joint lee legendary lotus match medium meridian metropolitan modulus'
  + ' mosaic news noble northwestern outdoor pacific panic pattern penny perimeter pinnacle pioneer planet pool porch post'
  + ' principal red regency rejoice reply rhythm root rum sea snail southern southland star stride sun supreme team ten'
  + ' universal vertical viking').split(' '));
// What people call a company, where neither its name, its other names nor its website's address says it.
const ALSO_CALLED = { Q380: ['Facebook', 'WhatsApp'], Q7414: ['Disney'] };
const LEAST_KNOWN = 5; // languages
const log = (line) => console.log(`${new Date().toISOString()} ${line}`);
const wait = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); });

// ---------------------------------------------------------------- SEC

// Not companies to look for: real estate and commodity trusts without a business of their own, blank checks, asset-backed.
const SHELLS = new Set(['6770', '6221', '6189', '6199']);

async function* tabRows(stream) {
  let header = null;
  let rest = '';
  const read = (line) => {
    const cells = line.replace(/\r$/, '').split('\t');
    if (!header) { header = cells; return null; }
    return Object.fromEntries(header.map((name, i) => [name, (cells[i] || '').trim()]));
  };
  for await (const chunk of stream) {
    const lines = (rest + chunk).split('\n');
    rest = lines.pop();
    for (const line of lines) { const row = read(line); if (row) yield row; }
  }
  if (rest) { const row = read(rest); if (row) yield row; }
}

async function fromSec(dir) {
  const ask = async (url) => {
    const response = await fetch(url, { headers: { 'User-Agent': USER_AGENT }, signal: AbortSignal.timeout(60000) });
    if (!response.ok) throw new Error(`${url} answered ${response.status}`);
    return response;
  };
  const { data } = await (await ask('https://www.sec.gov/files/company_tickers_exchange.json')).json();
  const listed = new Map();
  for (const [cik, name, , exchange] of data) if (/^(Nasdaq|NYSE|CBOE|TXSE)$/.test(exchange || '') && !listed.has(cik)) listed.set(cik, name);
  const page = 'https://www.sec.gov/data-research/sec-markets-data/financial-statement-data-sets';
  const quarters = [...(await (await ask(page)).text()).matchAll(/href="([^"]+\/(\d{4}q\d)\.zip)"/g)]
    .map(([, href, quarter]) => ({ quarter, url: new URL(href, page).href })).sort((a, b) => b.quarter.localeCompare(a.quarter)).slice(0, 2);
  if (quarters.length < 2) throw new Error("The SEC's page lists no quarterly files");
  const out = new Map();
  for (const { quarter, url } of quarters) {
    const file = path.join(dir, `${quarter}.zip`);
    if (!fs.existsSync(file)) await downloadToFile(url, file, { label: `SEC ${quarter}` });
    for await (const row of tabRows(await entryStream(file, /^sub\.txt$/))) {
      const cik = Number(row.cik);
      if (!listed.has(cik) || out.has(cik) || row.countryba !== 'US' || !row.bas1 || SHELLS.has(row.sic)) continue;
      out.set(cik, {
        cik, legal: listed.get(cik).replace(/\s*\/[A-Z]{2,3}\/?\s*$/i, ''), ein: /^\d{9}$/.test(row.ein) && Number(row.ein) ? row.ein : null, phone: row.baph.replace(/\D/g, '').slice(-10) || null,
        hq: { street: row.bas1, street2: row.bas2 || null, city: row.cityba, state: row.stprba, zip: row.zipba.slice(0, 5) },
      });
    }
  }
  log(`SEC: ${listed.size} listed companies, ${out.size} with a business address in the United States (${quarters.map((q) => q.quarter).join(', ')})`);
  return out;
}

// ---------------------------------------------------------------- Wikidata

/** One question at a time, a breath between them, and waiting as long as it asks: Wikidata serves everybody for free. */
async function wikidata(params) {
  for (let attempt = 1; ; attempt += 1) {
    await wait(500);
    const response = await fetch('https://www.wikidata.org/w/api.php', {
      method: 'POST', headers: { 'User-Agent': USER_AGENT }, body: new URLSearchParams({ format: 'json', ...params }), signal: AbortSignal.timeout(60000),
    }).catch((error) => ({ ok: false, status: error.message }));
    if (response.ok) {
      const answer = await response.json();
      if (!answer.error) return answer;
      response.status = answer.error.code;
    }
    if (attempt === 6) throw new Error(`Wikidata answered ${response.status}`);
    const asked = Number(response.headers?.get('retry-after')) || 0;
    log(`Wikidata answered ${response.status}; waiting`);
    await wait(Math.max(asked * 1000, attempt * 15000));
  }
}

const valueOf = (claim) => (claim?.mainsnak || claim)?.datavalue?.value ?? null;
const labelOf = (entity) => entity.labels?.en?.value || entity.labels?.mul?.value || null;
const pointOf = (value) => (value ? [Number(value.latitude.toFixed(5)), Number(value.longitude.toFixed(5))] : null);
const chunks = (list, size) => Array.from({ length: Math.ceil(list.length / size) }, (_, i) => list.slice(i * size, (i + 1) * size));

async function fromWikidata(dir) {
  // Business, public company, enterprise, company, technology company, airline, retail chain, aircraft and film makers, …
  const kinds = ['Q4830453', 'Q891723', 'Q6881511', 'Q783794', 'Q18388277', 'Q1058914', 'Q507619', 'Q219577', 'Q22687', 'Q658255'];
  // Many well-known ones are filed under something else ("streaming service", "artificial intelligence company"): those with
  // an industry, and those with a number at the SEC, are read too.
  const asked = [
    `haswbstatement:P17=Q30 haswbstatement:P159 haswbstatement:${kinds.map((kind) => `P31=${kind}`).join('|')}`,
    'haswbstatement:P17=Q30 haswbstatement:P159 haswbstatement:P452',
    'haswbstatement:P159 haswbstatement:P5531',
  ];
  const all = new Set(ALSO_READ);
  for (const srsearch of asked) {
    for (let offset = 0; offset < MOST_FROM_WIKIDATA; offset += 500) {
      const { query } = await wikidata({ action: 'query', list: 'search', srnamespace: '0', srlimit: '500', sroffset: String(offset), srprop: '',
        srsort: 'incoming_links_desc', srsearch });
      for (const hit of query.search) all.add(hit.title);
      if (query.search.length < 500) break;
    }
  }
  const ids = [...all];
  log(`Wikidata: ${ids.length} to read`);
  const found = [];
  // It answers about ten questions a minute: what was read stays in the working folder, so a run that stopped goes on.
  const kept = path.join(dir, 'wikidata-read.ndjson');
  const read = new Set();
  if (fs.existsSync(kept)) {
    for (const line of fs.readFileSync(kept, 'utf8').split('\n').filter(Boolean)) {
      const { ids: done, companies } = JSON.parse(line);
      done.forEach((id) => read.add(id));
      found.push(...companies);
    }
  }
  for (const batch of chunks(ids.filter((id) => !read.has(id)), 50)) {
    const { entities } = await wikidata({ action: 'wbgetentities', ids: batch.join('|'), props: 'labels|aliases|claims|sitelinks', languages: 'en|mul' });
    const before = found.length;
    for (const [id, entity] of Object.entries(entities)) {
      const claims = entity.claims || {};
      const label = labelOf(entity);
      const weight = Object.keys(entity.sitelinks || {}).filter((site) => /^[a-z_]+wiki$/.test(site) && site !== 'commonswiki').length;
      // P576: it has ended.
      if (!label || claims.P576 || weight < LEAST_KNOWN) continue;
      const seats = (claims.P159 || []).filter((claim) => claim.rank !== 'deprecated' && !claim.qualifiers?.P582)
        .sort((a, b) => (b.rank === 'preferred') - (a.rank === 'preferred'));
      const [seat] = seats;
      if (!seat) continue;
      found.push({
        id, weight, label, aliases: (entity.aliases?.en || []).map((alias) => alias.value), place: valueOf(seat)?.id,
        at: pointOf(valueOf(seat.qualifiers?.P625?.[0])), cik: Number(valueOf(claims.P5531?.[0])) || null,
        web: (claims.P856 || []).filter((claim) => claim.rank !== 'deprecated').map(valueOf).find(Boolean) || null,
      });
    }
    fs.appendFileSync(kept, `${JSON.stringify({ ids: batch, companies: found.slice(before) })}\n`);
  }
  const places = new Map();
  for (const batch of chunks([...new Set(found.map((company) => company.place).filter(Boolean))], 50)) {
    const { entities } = await wikidata({ action: 'wbgetentities', ids: batch.join('|'), props: 'claims' });
    for (const [id, entity] of Object.entries(entities)) {
      const point = pointOf(valueOf(entity.claims?.P625?.[0]));
      const country = (entity.claims?.P17 || []).map((claim) => valueOf(claim)?.id);
      if (point && country.includes('Q30')) places.set(id, point);
    }
  }
  const out = found.map((company) => ({ ...company, at: company.at || places.get(company.place) || null })).filter((company) => company.at || company.cik);
  log(`Wikidata: ${ids.length} companies read, ${out.length} kept`);
  return out;
}

// ---------------------------------------------------------------- both together

const LEGAL = /[\s,]+(incorporated|inc|corporation|corp|company|co|limited|ltd|llc|l\.?l\.?c|l\.?p|plc|n\.?v|s\.?a|holdings?|group|com)\.?$/i;

/** A name without "Inc.", "Corp" and the like: "Meta Platforms, Inc." is "Meta Platforms". */
function plainName(name) {
  let text = String(name).trim();
  for (let i = 0; i < 3; i += 1) { const next = text.replace(LEGAL, '').replace(/[\s,&]+$/, ''); if (next.length < 2) break; text = next; }
  return text;
}

const domainOf = (web) => { try { return new URL(web).hostname.replace(/^www\./, '').toLowerCase(); } catch { return null; } };
const startCase = (text) => (text === text.toUpperCase() ? text.toLowerCase().replace(/(?<![\p{L}'])\p{L}/gu, (letter) => letter.toUpperCase()) : text);

/**
 * The short name in a company's own web address: "meta" of Meta Platforms (meta.com), "ups" of United Parcel Service (ups.com).
 * Only the first word of its name or its initials, so "corporate" and "movies" are not names; and no school, whose first word
 * is mostly a surname ("smith" is a lot of businesses before it is Smith College).
 */
function nameInDomain(domain, label) {
  if (!domain || domain.endsWith('.edu')) return null;
  const short = domain.split('.').at(-2) || '';
  const words = fold(label).split(' ').filter((word) => word !== 'the');
  return short.length >= 3 && !EVERYDAY.has(short) && (short === words[0] || short === words.map((word) => word[0]).join('')) ? short : null;
}

function together(sec, known) {
  const out = [];
  const taken = new Set();
  const companies = known.map((company) => {
    const filing = company.cik && !taken.has(company.cik) ? sec.get(company.cik) : null;
    if (filing) taken.add(company.cik);
    return { ...company, filing };
  });
  for (const [cik, filing] of sec) if (!taken.has(cik)) companies.push({ id: `CIK${cik}`, weight: 1, label: plainName(startCase(filing.legal)), aliases: [], filing });
  for (const { id, weight, label, aliases, at, web, filing } of companies) {
    const names = new Set();
    for (const name of [label, plainName(label), filing?.legal, filing && plainName(filing.legal), ...aliases, ...aliases.map(plainName)]) {
      const key = fold(name);
      // Not a stock ticker ("META" is the name, "GOOGL" isn't), an address on the web, or one letter.
      if (key.length < 2 || (/^[A-Z.]{1,5}$/.test(name) && fold(label) !== key && weight < 60) || /^(www|https?) /.test(key) || EVERYDAY.has(key)) continue;
      names.add(key);
    }
    const also = [nameInDomain(domainOf(web), label), ...(ALSO_CALLED[id] || []).map(fold)].filter(Boolean);
    out.push({
      id, name: label, names: [...new Set([...also, ...names])].slice(0, 12), weight, ...(web ? { domain: domainOf(web) } : {}), ...(at ? { at } : {}),
      ...(filing ? { cik: filing.cik, legal: startCase(filing.legal), ...(filing.ein ? { ein: filing.ein } : {}), ...(filing.phone ? { phone: filing.phone } : {}), hq: filing.hq } : {}),
    });
  }
  return out.sort((a, b) => b.weight - a.weight || a.id.localeCompare(b.id));
}

async function main() {
  const at = process.argv.indexOf('--out');
  const file = at > 0 ? path.resolve(process.argv[at + 1]) : OUT;
  const dir = process.env.KNOWN_COMPANIES_CACHE || fs.mkdtempSync(path.join(os.tmpdir(), 'known-companies-'));
  const [sec, known] = await Promise.all([fromSec(dir), fromWikidata(dir)]);
  const companies = together(sec, known);
  if (companies.length < 4000) throw new Error(`Only ${companies.length} companies: left ${file} as it is`);
  fs.writeFileSync(file, `${companies.map((company) => JSON.stringify(company)).join('\n')}\n`);
  log(`${companies.length} companies, ${companies.filter((c) => c.cik).length} of them listed -> ${file} (${(fs.statSync(file).size / 1e6).toFixed(2)} MB)`);
}

if (require.main === module) main().catch((error) => { console.error(error.message); process.exitCode = 1; });
module.exports = { plainName };
