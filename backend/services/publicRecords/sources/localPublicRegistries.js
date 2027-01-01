'use strict';

/**
 * Wave 2C & Wave 3: Additional explicitly terms-verified (`Public Domain`, `CC0 1.0`, `ODC PDDL`,
 * `Public Domain U.S. Government`) state, county, and municipal business, liquor, auto, and food-establishment
 * registries (zero fees, zero API keys):
 *
 *   nola_biz        City of New Orleans Active Occupational Licenses (CC0 1.0, ~17k)
 *   co_liquor       Colorado Liquor Licenses (Public Domain, ~20.5k)
 *   tx_mixed_bev    Texas Mixed Beverage TABC Permits (Public Domain, ~35.4k)
 *   buffalo_biz     City of Buffalo, NY Business Licenses (Public Domain US Gov, active)
 *   ct_auto         Connecticut Licensed Auto Dealers & Repairers (Public Domain, ~5.4k)
 *   moco_food       Montgomery County, MD Food Establishment Inspections (Public Domain, ~13k)
 *   austin_food     City of Austin, TX Food Establishment Inspections (Public Domain, ~6.4k)
 *   cambridge_food  City of Cambridge, MA Food Establishment Permits (ODC PDDL, ~7.1k)
 *   boston_food     City of Boston, MA Active Food & Licensing Board Licenses (ODC PDDL, ~7k)
 *   pgh_food        Allegheny County / Pittsburgh, PA Active Food Facilities (CC0 1.0, ~5.2k)
 *   clark_food      Clark County, WA Food Inspection Sites (no licence label, ~1.6k)
 *   or_olcc_liquor  Oregon Liquor and Cannabis Commission licences (no licence label, ~20k current)
 *
 * `permit` on a row: as in federalLists.js, what the catalog build decides a map pin from.
 *
 * Privacy firewall: owner/applicant/manager names are never stored in catalog rows; email columns are never read;
 * personal-name sole proprietors on municipal lists are flagged `is_individual: true, is_home_like: true`.
 */

const crypto = require('node:crypto');
const fs = require('node:fs');
const readline = require('node:readline');
const config = require('../../../config/publicRecordSources');
const { arcgisQueryToFile } = require('../download');
const { looksLikePersonName } = require('../normalize');

const ORG_SIGNAL = /\b(llc|l\.l\.c|inc|corp|corporation|company|co\.|ltd|llp|lp|lllp|pc|p\.c|pllc|pa|p\.a|association|associates|partners|partnership|group|holdings|enterprises|ventures|trust|foundation|church|ministries|school|academy|clinic|hospital|center|centre|medical|dental|health|pharmacy|bank|credit union|insurance|realty|properties|management|consulting|services|solutions|systems|technologies|tech|studio|studios|salon|spa|barber|grill|cafe|coffee|bakery|pizza|kitchen|restaurant|bar|pub|tavern|brewery|winery|market|mart|store|shop|auto|motors|garage|plumbing|electric|electrical|heating|cooling|hvac|roofing|construction|builders|contracting|contractors|landscaping|lawn|cleaning|cleaners|janitorial|moving|storage|transport|trucking|logistics|supply|supplies|manufacturing|industries|industrial|design|media|productions|photography|law|legal|cpa|accounting|tax|financial|capital|investments|fitness|gym|yoga|vet|veterinary|animal|pet|care|daycare|preschool|childcare|learning|hotel|motel|inn|resort|apartments|homes|housing)\b/i;
const CORP_OWNERSHIP = /\b(corp|corporation|inc|llc|l\.l\.c|llp|lp|partnership|company|non-?profit|nonprofit|trust|assoc|association|government|public|coop|co-op|joint venture|ltd|limited)\b/i;
const nameTokens = (text) => String(text || '').toLowerCase().split(/[^\p{L}']+/u).filter(Boolean);

function isOwnName(dbaName, legalName) {
  const own = new Set(nameTokens(legalName));
  const words = nameTokens(dbaName);
  return words.length > 0 && !/\d/.test(String(dbaName)) && words.every((w) => own.has(w));
}

function looksLikeIndividualSoleProp(legalName, dbaName, ownershipType = null) {
  const legal = String(legalName || '').trim();
  const dba = String(dbaName || '').trim();
  const ownType = String(ownershipType || '').trim();
  // An explicit corporate/LLC/entity ownership type or corporate legal name is never a personal sole proprietor.
  if (ownType && CORP_OWNERSHIP.test(ownType)) return false;
  if (legal && ORG_SIGNAL.test(legal)) return false;
  const distinctDba = Boolean(dba) && dba.toLowerCase() !== legal.toLowerCase();
  const sole = /\b(sole\s*prop|individual|person|natural)\b/i.test(ownType);
  if (distinctDba && legal) return isOwnName(dba, legal) && (sole || looksLikePersonName(legal));
  const target = distinctDba ? dba : legal;
  if (!target || ORG_SIGNAL.test(target)) return false;
  return /^[A-Z][A-Z'-]+,\s*[A-Z][A-Z'-]+(\s+[A-Z]\.?)?$/i.test(target) || looksLikePersonName(target);
}

const titleCase = (text) => {
  const s = String(text || '').replace(/\s+/g, ' ').trim();
  if (!s) return null;
  if (s === s.toUpperCase() || s === s.toLowerCase()) {
    return s.toLowerCase().replace(/(?<![a-z]['’])\b([a-z])/g, (ch) => ch.toUpperCase())
      .replace(/\b(Llc|Llp|Lp|Pc|Pllc|P\.c\.|Usa|Us)\b/g, (w) => w.toUpperCase());
  }
  return s;
};

const cleanZip = (raw) => String(raw || '').trim().replace(/\.0+$/, '');

// ── 1. New Orleans Active Occupational Licenses (CC0 1.0, ~17k) ──────────────────────────────────────────────────────
const nolaBiz = {
  key: 'nola_biz',
  files: () => [{ role: 'active', name: 'nola-biz.csv', url: config.SOURCES.nola_biz.files.active.url }],
  async stage(ctx) {
    const { normalize: n } = ctx;
    let kept = 0;
    for await (const row of ctx.csvRows(ctx.file('active'), {
      label: 'New Orleans Active Occupational Licenses',
      columns: ['businesslicensenumber', 'businessname', 'businessaddress', 'city', 'state', 'zip'],
      optional: ['businessphone', 'businessstartdate', 'businesstype', 'suite', 'ownername'],
    })) {
      const id = (row.businesslicensenumber || '').replace(/\s/g, '');
      const rawName = n.clean(row.businessname);
      if (!id || !rawName) continue;
      const owner = n.clean(row.ownername);
      const isInd = looksLikeIndividualSoleProp(rawName, null);
      const formed = n.isoDate(row.businessstartdate);
      const btype = n.clean(row.businesstype);
      const more = await ctx.put({
        source_id: id,
        kind: 'registration',
        name: titleCase(rawName) || rawName,
        address: row.businessaddress,
        address2: row.suite,
        city: titleCase(row.city) || 'New Orleans',
        state: n.state(row.state) || 'LA',
        zipcode: cleanZip(row.zip),
        phone: row.businessphone,
        status: 'ACTIVE',
        valid_from: formed,
        is_individual: isInd,
        is_home_like: isInd ? true : undefined,
        individual_credential: false,
        identifiers: { licence: id },
        facts: { registration: { entity_type: btype || 'Business license', ...(formed ? { formed } : {}) } },
        private_people: owner ? [owner] : [],
      });
      if (!more) break;
      kept += 1;
    }
    ctx.rowsRead = kept;
  },
};

// ── 2. Colorado Liquor Licenses (Public Domain, ~20.5k) ──────────────────────────────────────────────────────────────
const coLiquor = {
  key: 'co_liquor',
  files: () => [{ role: 'active', name: 'co-liquor.csv', url: config.SOURCES.co_liquor.files.active.url }],
  async stage(ctx) {
    const { normalize: n } = ctx;
    const today = ctx.today;
    let kept = 0;
    for await (const row of ctx.csvRows(ctx.file('active'), {
      label: 'Colorado Liquor Licenses',
      columns: ['licensename', 'doingbusinessas', 'licensenumber', 'licensetype', 'expiration', 'streetaddress', 'city', 'state', 'zip'].map((c) => c === 'licensename' ? 'licenseename' : c),
      optional: ['location'],
    })) {
      const id = (row.licensenumber || '').replace(/\s/g, '');
      const name = n.clean(row.doingbusinessas) || n.clean(row.licenseename);
      const st = n.state(row.state) || 'CO';
      if (!id || !name || st !== 'CO') continue;
      const exp = n.isoDate(row.expiration);
      if (ctx.scope.activeOnly && exp && exp < today) continue;
      const type = n.clean(row.licensetype);
      const [, lng, lat] = /^POINT \((-?[\d.]+) (-?[\d.]+)\)$/.exec(String(row.location || '').trim()) || [];
      const more = await ctx.put({
        source_id: id,
        kind: 'liquor_licence',
        name: titleCase(name) || name,
        permit: exp ? { types: [String(type || '').replace(/\s*\((?:city|county|state)\)$/i, '')], lat, lng } : null,
        address: row.streetaddress,
        city: titleCase(row.city),
        state: 'CO',
        zipcode: cleanZip(row.zip),
        status: 'ACTIVE',
        valid_until: exp,
        is_individual: false,
        is_home_like: false,
        identifiers: { licence: id },
        facts: { trade: { kind: 'liquor', type: type || undefined, ...(exp ? { expires: exp } : {}) } },
        private_people: [],
      });
      if (!more) break;
      kept += 1;
    }
    ctx.rowsRead = kept;
  },
};

// ── 3. Texas Mixed Beverage Tax Permits (Public Domain, ~35.4k active bars/restaurants) ──────────────────────────────
const txMixedBev = {
  key: 'tx_mixed_bev',
  files: () => [{ role: 'active', name: 'tx-mixed-bev.csv', url: config.SOURCES.tx_mixed_bev.files.active.url }],
  async stage(ctx) {
    const { normalize: n } = ctx;
    const seen = new Set();
    let kept = 0;
    for await (const row of ctx.csvRows(ctx.file('active'), {
      label: 'Texas Mixed Beverage Tax Permits',
      columns: ['taxpayernumber', 'locationnumber', 'locationname', 'locationaddressnumber', 'locationaddresstext',
        'locationstate', 'locationcity', 'locationzipcode', 'tabcpermitno', 'outofbusinessdate'],
      optional: ['naicscode', 'responsibilitybegindate'],
    })) {
      if (ctx.scope.activeOnly && n.clean(row.outofbusinessdate)) continue;
      const st = n.state(row.locationstate) || 'TX';
      if (st !== 'TX') continue;
      const permit = (row.tabcpermitno || '').replace(/\s/g, '');
      const tp = (row.taxpayernumber || '').replace(/\s/g, '');
      const loc = (row.locationnumber || '').replace(/\s/g, '');
      const id = permit || `${tp}-${loc}`;
      if (!id || seen.has(id)) continue;
      seen.add(id);
      const name = n.clean(row.locationname);
      if (!name) continue;
      const street = [row.locationaddressnumber, row.locationaddresstext].map((v) => String(v || '').trim()).filter(Boolean).join(' ');
      const formed = n.isoDate(row.responsibilitybegindate);
      const more = await ctx.put({
        source_id: id,
        kind: 'liquor_licence',
        name: titleCase(name) || name,
        permit: { types: [row.naicscode] },
        address: street,
        city: titleCase(row.locationcity),
        state: 'TX',
        zipcode: cleanZip(row.locationzipcode),
        status: 'ACTIVE',
        valid_from: formed,
        is_individual: false,
        is_home_like: false,
        identifiers: { licence: id },
        facts: {
          trade: { kind: 'liquor', type: 'Mixed beverage permit' },
          ...(row.naicscode ? { registration: { naics: String(row.naicscode).trim() } } : {}),
        },
        private_people: [],
      });
      if (!more) break;
      kept += 1;
    }
    ctx.rowsRead = kept;
  },
};

// ── 4. Buffalo, NY Business Licenses (Public Domain U.S. Government) ─────────────────────────────────────────────────
const buffaloBiz = {
  key: 'buffalo_biz',
  files: () => [{ role: 'active', name: 'buffalo-biz.csv', url: config.SOURCES.buffalo_biz.files.active.url }],
  async stage(ctx) {
    const { normalize: n } = ctx;
    const seen = new Set();
    let kept = 0;
    for await (const row of ctx.csvRows(ctx.file('active'), {
      label: 'Buffalo Business Licenses',
      columns: ['licensenumber', 'businessname', 'dbaname', 'description', 'licensestatus', 'address', 'city', 'state', 'zipcode'],
      optional: ['licensedate', 'expiredate', 'uniquekey'],
    })) {
      const status = n.clean(row.licensestatus) || '';
      if (ctx.scope.activeOnly && !/^active$/i.test(status)) continue;
      const id = (row.licensenumber || row.uniquekey || '').replace(/\s/g, '');
      const legal = n.clean(row.businessname);
      const dba = n.clean(row.dbaname);
      const name = dba || legal;
      if (!id || !name || seen.has(id)) continue;
      seen.add(id);
      const isInd = looksLikeIndividualSoleProp(legal, dba);
      const formed = n.isoDate(row.licensedate);
      const more = await ctx.put({
        source_id: id,
        kind: 'registration',
        name: titleCase(name) || name,
        address: row.address,
        city: titleCase(row.city) || 'Buffalo',
        state: n.state(row.state) || 'NY',
        zipcode: cleanZip(row.zipcode),
        status: 'ACTIVE',
        valid_from: formed,
        is_individual: isInd,
        is_home_like: isInd ? true : undefined,
        individual_credential: false,
        identifiers: { licence: id },
        facts: { registration: { entity_type: n.clean(row.description) || 'Business license', ...(formed ? { formed } : {}) } },
        private_people: [],
      });
      if (!more) break;
      kept += 1;
    }
    ctx.rowsRead = kept;
  },
};

// ── 5. Connecticut Licensed Auto Dealers & Repairers (Public Domain, ~5.4k) ──────────────────────────────────────────
const ctAuto = {
  key: 'ct_auto',
  files: () => [{ role: 'active', name: 'ct-auto.csv', url: config.SOURCES.ct_auto.files.active.url }],
  async stage(ctx) {
    const { normalize: n } = ctx;
    const today = ctx.today;
    const seen = new Set();
    let kept = 0;
    for await (const row of ctx.csvRows(ctx.file('active'), {
      label: 'Connecticut Auto Dealers and Repairers',
      columns: ['licensenum', 'businessname', 'businessaddress', 'city', 'state', 'zipcode', 'licenseexpiration', 'licensetype'],
    })) {
      const st = n.state(row.state);
      if (st !== 'CT') continue;
      const id = (row.licensenum || '').replace(/\s/g, '');
      const name = n.clean(row.businessname);
      if (!id || !name || seen.has(id)) continue;
      seen.add(id);
      const exp = n.isoDate(row.licenseexpiration);
      if (ctx.scope.activeOnly && exp && exp < today) continue;
      const more = await ctx.put({
        source_id: id,
        kind: 'contractor_licence',
        name: titleCase(name) || name,
        address: row.businessaddress,
        city: titleCase(row.city),
        state: 'CT',
        zipcode: cleanZip(row.zipcode),
        status: 'ACTIVE',
        valid_until: exp,
        is_individual: false,
        is_home_like: false,
        identifiers: { licence: id },
        facts: { licence: { type: titleCase(row.licensetype) || 'Auto dealer / repairer', ...(exp ? { expires: exp } : {}) } },
        private_people: [],
      });
      if (!more) break;
      kept += 1;
    }
    ctx.rowsRead = kept;
  },
};

// ── 6. Montgomery County, MD Food Establishment Inspections (Public Domain, since Jul 2024, ~13k) ────────────────────
const mocoFood = {
  key: 'moco_food',
  files: () => [{
    role: 'inspections',
    name: 'moco-food.json',
    async fetch(dest) {
      // Aggregate server-side to one row per place, inspection day and result (~20k rows vs 3.9M raw violation rows).
      const params = new URLSearchParams({
        $select: 'registration_number,inspection_start_date,status,max(business_name) as business_name,'
          + 'max(address) as address,max(city) as city,max(state) as state,max(zip) as zip,'
          + 'max(business_subtype) as business_subtype',
        $group: 'registration_number,inspection_start_date,status',
        $limit: '500000',
      });
      const url = `https://data.montgomerycountymd.gov/resource/dkrp-gr48.json?${params.toString()}`;
      const res = await fetch(url, {
        headers: { 'User-Agent': 'PantopusCatalog/1.0' },
        signal: AbortSignal.timeout(60000),
      });
      if (!res.ok) throw new Error(`MoCo food SoQL HTTP ${res.status}`);
      fs.writeFileSync(dest, Buffer.from(await res.arrayBuffer()));
    },
  }],
  async stage(ctx) {
    const { normalize: n } = ctx;
    const rows = JSON.parse(fs.readFileSync(ctx.file('inspections'), 'utf8'));
    // Each place's latest finished inspection. A day with two results counts as the worse one, so a failed inspection
    // is never shown as passed.
    const RANK = { pass: 1, fail: 2 };
    const places = new Map();
    for (const row of Array.isArray(rows) ? rows : []) {
      const id = String(row.registration_number || '').replace(/\s/g, '');
      if (!id) continue;
      if (!places.has(id)) places.set(id, { row, last: null });
      const place = places.get(id);
      const result = n.clean(row.status) || '';
      const closed = /out of business|closed/i.test(result);
      const rank = closed ? 3 : RANK[result.toLowerCase()];
      const date = n.isoDate(row.inspection_start_date);
      // A cancelled or incomplete inspection has no result.
      if (!rank || !date) continue;
      const { last } = place;
      if (!last || date > last.date || (date === last.date && rank > last.rank)) {
        place.row = row;
        place.last = { date, result, rank, closed };
      }
    }
    let kept = 0;
    for (const [id, { row, last }] of places) {
      const name = n.clean(row.business_name);
      const st = n.state(row.state) || 'MD';
      if (!name || st !== 'MD') continue;
      const closed = Boolean(last && last.closed);
      if (ctx.scope.activeOnly && closed) continue;
      const date = last ? last.date : null;
      const more = await ctx.put({
        source_id: id,
        kind: 'registration',
        name: titleCase(name) || name,
        permit: last ? { types: [row.business_subtype] } : null,
        address: row.address,
        city: titleCase(row.city),
        state: 'MD',
        zipcode: cleanZip(row.zip),
        status: closed ? 'CLOSED' : 'ACTIVE',
        source_updated_at: date || null,
        is_individual: false,
        is_home_like: false,
        identifiers: { licence: `MOCO${id}` },
        facts: {
          registration: { entity_type: 'Food establishment' },
          ...(last ? { inspection: { last_date: last.date, result: last.result } } : {}),
        },
        private_people: [],
      });
      if (!more) break;
      kept += 1;
    }
    ctx.rowsRead = kept;
  },
};

// ── 7. Austin, TX Food Establishment Inspections (Public Domain, ~6.4k active) ───────────────────────────────────────
const austinFood = {
  key: 'austin_food',
  files: () => [{ role: 'inspections', name: 'austin-food.csv', url: config.SOURCES.austin_food.files.inspections.url }],
  async stage(ctx) {
    const { normalize: n } = ctx;
    const cutoff = new Date(Date.now() - 3 * 365 * 86400000).toISOString().slice(0, 10);
    const latest = new Map();
    for await (const row of ctx.csvRows(ctx.file('inspections'), {
      label: 'Austin Food Inspections',
      columns: ['facilityid', 'restaurantname', 'zipcode', 'inspectiondate', 'score', 'address'],
      optional: ['inspectionscorecategory'],
    })) {
      const id = (row.facilityid || '').replace(/\s/g, '');
      const name = n.clean(row.restaurantname);
      if (!id || !name) continue;
      const date = n.isoDate(row.inspectiondate) || '';
      const prev = latest.get(id);
      if (!prev || date >= prev.date) {
        // Strip trailing "Austin, TX 787..." from combined address
        const street = String(row.address || '').replace(/\s+Austin,?\s+TX\b.*$/i, '').trim();
        latest.set(id, { id, name, date, street, zip: cleanZip(row.zipcode), score: n.clean(row.score) });
      }
    }
    let kept = 0;
    for (const item of latest.values()) {
      if (ctx.scope.activeOnly && item.date && item.date < cutoff) continue;
      const more = await ctx.put({
        source_id: item.id,
        kind: 'registration',
        name: titleCase(item.name) || item.name,
        address: item.street,
        city: 'Austin',
        state: 'TX',
        zipcode: item.zip,
        status: 'ACTIVE',
        source_updated_at: item.date || null,
        is_individual: false,
        is_home_like: false,
        identifiers: { licence: `ATX${item.id}` },
        facts: {
          registration: { entity_type: 'Food establishment' },
          ...(item.date ? { inspection: { last_date: item.date, ...(item.score ? { score: item.score } : {}) } } : {}),
        },
        private_people: [],
      });
      if (!more) break;
      kept += 1;
    }
    ctx.rowsRead = kept;
  },
};

// ── 8. Cambridge, MA Food Establishment Permits (ODC PDDL, ~7.1k) ────────────────────────────────────────────────────
const cambridgeFood = {
  key: 'cambridge_food',
  files: () => [{ role: 'permits', name: 'cambridge-food.csv', url: config.SOURCES.cambridge_food.files.permits.url }],
  async stage(ctx) {
    const { normalize: n } = ctx;
    const seen = new Set();
    let kept = 0;
    for await (const row of ctx.csvRows(ctx.file('permits'), {
      label: 'Cambridge Food Establishment Permits',
      columns: ['id', 'fulladdress', 'status', 'businessname', 'dba'],
      optional: ['issuedate', 'permittype'],
    })) {
      const id = (row.id || '').replace(/\s/g, '');
      const name = n.clean(row.dba) || n.clean(row.businessname);
      if (!id || !name || seen.has(id)) continue;
      seen.add(id);
      const status = n.clean(row.status) || '';
      if (ctx.scope.activeOnly && status && !/^(complete|active|issued)$/i.test(status)) continue;
      const fullAddr = String(row.fulladdress || '').trim();
      const street = fullAddr.split(',')[0].trim();
      const zipMatch = /\b(\d{5})\b/.exec(fullAddr);
      const formed = n.isoDate(row.issuedate);
      const more = await ctx.put({
        source_id: id,
        kind: 'registration',
        name: titleCase(name) || name,
        address: street,
        city: 'Cambridge',
        state: 'MA',
        zipcode: zipMatch ? zipMatch[1] : null,
        status: 'ACTIVE',
        valid_from: formed,
        is_individual: false,
        is_home_like: false,
        identifiers: { licence: `CAMB${id}` },
        facts: { registration: { entity_type: 'Food establishment' } },
        private_people: [],
      });
      if (!more) break;
      kept += 1;
    }
    ctx.rowsRead = kept;
  },
};

// ── 9. Boston, MA Active Food & Licensing Board Licenses (ODC PDDL, ~7k combined) ────────────────────────────────────
async function fetchCkanCsv(packageId, dest) {
  const metaRes = await fetch(`https://data.boston.gov/api/3/action/package_show?id=${packageId}`, {
    headers: { 'User-Agent': 'PantopusCatalog/1.0' },
    signal: AbortSignal.timeout(20000),
  });
  if (!metaRes.ok) throw new Error(`Boston CKAN package ${packageId} HTTP ${metaRes.status}`);
  const j = await metaRes.json();
  const csvRes = (j.result?.resources || []).find((r) => /csv/i.test(r.format || '') && r.url);
  if (!csvRes) throw new Error(`Boston CKAN package ${packageId} has no CSV resource`);
  const dl = await fetch(csvRes.url, {
    headers: { 'User-Agent': 'PantopusCatalog/1.0' },
    signal: AbortSignal.timeout(60000),
  });
  if (!dl.ok) throw new Error(`Boston CSV ${packageId} HTTP ${dl.status}`);
  fs.writeFileSync(dest, Buffer.from(await dl.arrayBuffer()));
}

const bostonFood = {
  key: 'boston_food',
  files: () => [
    { role: 'food', name: 'boston-food.csv', fetch: (dest) => fetchCkanCsv('5e4182e3-ba1e-4511-88f8-08a70383e1b6', dest) },
    { role: 'licensing', name: 'boston-licensing.csv', fetch: (dest) => fetchCkanCsv('1b020058-038a-43fd-888b-529e76dec04a', dest) },
  ],
  async stage(ctx) {
    const { normalize: n } = ctx;
    const seen = new Set();
    let kept = 0;

    // Active Food Establishment Licenses
    if (ctx.file('food')) {
      for await (const row of ctx.csvRows(ctx.file('food'), {
        label: 'Boston Active Food Establishments',
        columns: ['businessname', 'dbaname', 'address', 'city', 'state', 'zip', 'licstatus'],
        optional: ['descript', 'dayphncleaned', 'propertyid', 'latitude', 'longitude'],
      })) {
        if (ctx.scope.activeOnly && !/^active$/i.test(String(row.licstatus || '').trim())) continue;
        const name = n.clean(row.dbaname) || n.clean(row.businessname);
        if (!name) continue;
        const key = `food-${(row.propertyid || name).replace(/\s+/g, '').slice(0, 20)}-${(row.address || '').replace(/\s+/g, '').slice(0, 15)}`;
        if (seen.has(key)) continue;
        seen.add(key);
        const more = await ctx.put({
          source_id: key,
          kind: 'registration',
          name: titleCase(name) || name,
          permit: { types: [row.descript], lat: row.latitude, lng: row.longitude },
          address: row.address,
          city: titleCase(row.city) || 'Boston',
          state: n.state(row.state) || 'MA',
          zipcode: cleanZip(row.zip),
          phone: row.dayphncleaned,
          status: 'ACTIVE',
          is_individual: false,
          is_home_like: false,
          identifiers: { licence: key },
          facts: { registration: { entity_type: n.clean(row.descript) || 'Food establishment' } },
          private_people: [],
        });
        if (!more) return;
        kept += 1;
      }
    }

    // Boston Licensing Board Licenses (restaurants, bars, lodging, entertainment)
    if (ctx.file('licensing')) {
      for await (const row of ctx.csvRows(ctx.file('licensing'), {
        label: 'Boston Licensing Board Licenses',
        columns: ['licensenum', 'status', 'businessname', 'dbaname'],
        optional: ['licensecategory', 'address', 'city', 'zip', 'dayphone', 'expires'],
      })) {
        if (ctx.scope.activeOnly && !/^active$/i.test(String(row.status || '').trim())) continue;
        const id = (row.licensenum || '').replace(/\s/g, '');
        const name = n.clean(row.dbaname) || n.clean(row.businessname);
        if (!id || !name || seen.has(id)) continue;
        seen.add(id);
        const exp = n.isoDate(row.expires);
        const more = await ctx.put({
          source_id: id,
          kind: 'registration',
          name: titleCase(name) || name,
          address: row.address,
          city: titleCase(row.city) || 'Boston',
          state: 'MA',
          zipcode: cleanZip(row.zip),
          phone: row.dayphone,
          status: 'ACTIVE',
          valid_until: exp,
          is_individual: false,
          is_home_like: false,
          identifiers: { licence: id },
          facts: { registration: { entity_type: n.clean(row.licensecategory) || 'Food establishment' } },
          private_people: [],
        });
        if (!more) return;
        kept += 1;
      }
    }
    ctx.rowsRead = kept;
  },
};

// ── 10. Allegheny County / Pittsburgh, PA Active Food Facilities (CC0 1.0, ~5.2k) ────────────────────────────────────
const pghFood = {
  key: 'pgh_food',
  files: () => [{ role: 'inspections', name: 'pgh-food.csv', url: config.SOURCES.pgh_food.files.inspections.url }],
  async stage(ctx) {
    const { normalize: n } = ctx;
    const latest = new Map();
    for await (const row of ctx.csvRows(ctx.file('inspections'), {
      label: 'Allegheny County Food Facilities',
      columns: ['id', 'facilityname', 'num', 'street', 'city', 'state', 'zipcode', 'inspectdt', 'permitstatus'],
      optional: ['category', 'placarddesc'],
    })) {
      const status = n.clean(row.permitstatus) || '';
      if (ctx.scope.activeOnly && !/^(active|about to expire)$/i.test(status)) continue;
      const name = n.clean(row.facilityname);
      const street = [row.num, row.street].map((v) => String(v || '').trim()).filter(Boolean).join(' ');
      if (!name) continue;
      const dedupeKey = `${name.toLowerCase()}|${street.toLowerCase()}|${cleanZip(row.zipcode)}`;
      const date = n.isoDate(row.inspectdt) || '';
      const prev = latest.get(dedupeKey);
      if (!prev || date >= prev.date) {
        latest.set(dedupeKey, {
          id: (row.id || '').replace(/\s/g, '') || dedupeKey.slice(0, 24),
          name,
          street,
          city: row.city,
          state: n.state(row.state) || 'PA',
          zip: cleanZip(row.zipcode),
          date,
          placard: n.clean(row.placarddesc),
          category: String(row.category || '').slice(0, 3),
        });
      }
    }
    let kept = 0;
    for (const item of latest.values()) {
      if (item.state !== 'PA') continue;
      const more = await ctx.put({
        source_id: `achd-${item.id}`,
        kind: 'registration',
        name: titleCase(item.name) || item.name,
        permit: { types: [item.category] },
        address: item.street,
        city: titleCase(item.city) || 'Pittsburgh',
        state: 'PA',
        zipcode: item.zip,
        status: 'ACTIVE',
        source_updated_at: item.date || null,
        is_individual: false,
        is_home_like: false,
        identifiers: { licence: `ACHD${item.id}` },
        facts: {
          registration: { entity_type: 'Food establishment' },
          ...(item.date ? { inspection: { last_date: item.date, result: item.placard || undefined } } : {}),
        },
        private_people: [],
      });
      if (!more) break;
      kept += 1;
    }
    ctx.rowsRead = kept;
  },
};

// ── 11. Clark County, WA Food Inspection Sites (no licence label, ~1.6k places in ~1.9k rows) ────────────────────────
// Each department of a store (bakery, deli, meat) has its own row; the point and the risk class are per row. The county
// employee named on every row (DESIG_EMPLOYEE) is never asked for.
const CLARK_FIELDS = 'OBJECTID,FACILITY_ID,FACILITY_NAME,SITE_ADDRESS,ZIP,PROGRAM_IDENTIFIER,PublishDt';

// The post office's city for each ZIP in the county; the others are Vancouver's.
const CLARK_CITIES = {
  98601: 'Amboy', 98604: 'Battle Ground', 98606: 'Brush Prairie', 98607: 'Camas', 98622: 'Heisson', 98629: 'La Center',
  98642: 'Ridgefield', 98671: 'Washougal', 98674: 'Woodland', 98675: 'Yacolt',
};

/** The county writes a kitchen's class by hand ("High", "Low - Bakery", "H-Deli", "L-coffee shop"). */
function clarkDepartment(text) {
  const words = String(text || '').toLowerCase();
  if (/base|public kitchen|cater|seasonal|cafeteria|banquet|pavilion/.test(words)) return null;
  if (/grocery/.test(words)) return 'Grocery';
  if (/meat/.test(words)) return 'Meat market';
  if (/bakery/.test(words)) return 'Bakery';
  if (/deli\b/.test(words)) return 'Deli';
  if (/espresso|coffee|starbucks/.test(words)) return 'Espresso';
  return 'Food service';
}

const clarkFood = {
  key: 'clark_food',
  files: () => [{
    role: 'sites',
    name: 'clark-food.ndjson',
    async fetch(dest) {
      const out = [];
      const size = 1000;
      for (let offset = 0; offset < 50000; offset += size) {
        const params = new URLSearchParams({
          where: '1=1', outFields: CLARK_FIELDS, outSR: '4326', orderByFields: 'OBJECTID ASC',
          resultOffset: String(offset), resultRecordCount: String(size), f: 'json',
        });
        const res = await fetch(`${config.SOURCES.clark_food.files.sites.url}?${params}`, {
          headers: { 'User-Agent': 'PantopusCatalog/1.0' },
          signal: AbortSignal.timeout(60000),
        });
        if (!res.ok) throw new Error(`Clark County food sites HTTP ${res.status}`);
        const page = await res.json();
        // ArcGIS reports a failure with HTTP 200.
        if (!Array.isArray(page.features)) throw new Error(`Clark County food sites: ${page.error?.message || 'no rows in the answer'}`);
        for (const { attributes, geometry } of page.features) out.push(JSON.stringify({ ...attributes, lat: geometry?.y, lng: geometry?.x }));
        if (page.features.length < size) break;
      }
      fs.writeFileSync(dest, `${out.join('\n')}\n`);
    },
  }],
  async stage(ctx) {
    const { normalize: n } = ctx;
    const places = new Map();
    for (const line of fs.readFileSync(ctx.file('sites'), 'utf8').split('\n')) {
      if (!line) continue;
      const row = JSON.parse(line);
      const id = n.clean(row.FACILITY_ID);
      const name = n.clean(row.FACILITY_NAME);
      if (!id || !name) continue;
      if (!places.has(id)) places.set(id, { row, name, departments: [] });
      places.get(id).departments.push(clarkDepartment(row.PROGRAM_IDENTIFIER));
    }
    let kept = 0;
    for (const [id, { row, name, departments }] of places) {
      const zip = n.zipcode(row.ZIP);
      // A deli, bakery or meat counter beside another department is a store's.
      const counters = departments.filter((department) => ['Deli', 'Bakery', 'Meat market'].includes(department));
      const type = counters.length && departments.length > 1 ? 'Grocery' : departments[0];
      const published = Number(row.PublishDt);
      const more = await ctx.put({
        source_id: id,
        kind: 'registration',
        name: titleCase(name) || name,
        permit: { types: [type], lat: row.lat, lng: row.lng },
        address: row.SITE_ADDRESS,
        city: CLARK_CITIES[zip] || 'Vancouver',
        state: 'WA',
        zipcode: zip,
        status: 'ACTIVE',
        source_updated_at: published ? new Date(published).toISOString().slice(0, 10) : null,
        is_individual: false,
        is_home_like: false,
        identifiers: { licence: id },
        facts: { registration: { entity_type: 'Food establishment' } },
        private_people: [],
      });
      if (!more) break;
      kept += 1;
    }
    ctx.rowsRead = kept;
  },
};

// ── 12. Oregon Liquor and Cannabis Commission licences (no licence label, ~20k current) ──────────────────────────────
const words = (text) => String(text || '').toLowerCase().split(/[^\p{L}\d]+/u).filter(Boolean);

/** "2412 S SANTIAM HWY LEBANON OR  97355-3050" with its city: the street and the ZIP. Null for another state's. */
function oregonAddress(text, city) {
  const match = /^(.*?),?\s+OR\s+(\d{5})(?:-\d*)?$/i.exec(String(text || '').trim());
  if (!match) return null;
  const line = match[1].trim();
  const town = String(city || '').trim();
  const street = town && line.toLowerCase().endsWith(town.toLowerCase()) ? line.slice(0, -town.length).replace(/[,\s]+$/, '') : line;
  return { street, zipcode: match[2] };
}

const orOlccLiquor = {
  key: 'or_olcc_liquor',
  files: () => [{ role: 'licences', name: 'or-olcc.csv', url: config.SOURCES.or_olcc_liquor.files.licences.url }],
  async stage(ctx) {
    const { normalize: n } = ctx;
    const seen = new Set();
    let kept = 0;
    for await (const row of ctx.csvRows(ctx.file('licences'), {
      label: 'Oregon liquor licenses',
      columns: ['licensenumber', 'businessname', 'businesslicensee', 'licensetype', 'licenseexpired', 'effectivedate', 'expirationdate',
        'inactivedate', 'physicaladdress', 'city'],
    })) {
      const id = (row.licensenumber || '').replace(/\s/g, '');
      const name = n.clean(row.businessname);
      const address = oregonAddress(row.physicaladdress, row.city);
      const expires = n.isoDate(row.expirationdate);
      if (!id || !name || !address || seen.has(id)) continue;
      if (ctx.scope.activeOnly && (!/^no$/i.test(row.licenseexpired) || n.clean(row.inactivedate) || !expires || expires < ctx.today)) continue;
      seen.add(id);
      const licensee = n.clean(row.businesslicensee);
      const own = new Set(words(licensee));
      const individual = looksLikePersonName(licensee) && words(name).every((word) => own.has(word));
      const since = n.isoDate(row.effectivedate);
      const type = n.clean(row.licensetype);
      const more = await ctx.put({
        source_id: id,
        kind: 'liquor_licence',
        name: titleCase(name) || name,
        permit: { types: [type] },
        address: address.street,
        city: titleCase(row.city),
        state: 'OR',
        zipcode: address.zipcode,
        status: 'ACTIVE',
        valid_from: since,
        valid_until: expires,
        is_individual: individual,
        is_home_like: individual || undefined,
        individual_credential: false,
        identifiers: { licence: id },
        facts: { trade: { kind: 'liquor', type: type || undefined, ...(expires ? { expires } : {}) } },
        private_people: [{ name: licensee, role: 'licensee' }],
      });
      if (!more) break;
      kept += 1;
    }
    ctx.rowsRead = kept;
  },
};

// ── 13. City of San Diego Active Business Tax Certificates (~85k CA businesses) ──────────────────────────────────────
const sdBiz = {
  key: 'sd_biz',
  files: () => [{ role: 'active', name: 'sd-biz.csv', url: config.SOURCES.sd_biz.files.active.url }],
  async stage(ctx) {
    const { normalize: n } = ctx;
    const seen = new Set();
    let kept = 0;
    for await (const row of ctx.csvRows(ctx.file('active'), {
      label: 'San Diego Active Businesses',
      columns: ['accountkey', 'accountstatus', 'businessownername', 'ownershiptype', 'datebusinessstart',
        'datecertexpiration', 'dbaname', 'naicscode', 'naicsdescription', 'addressno', 'addresspd',
        'addressroad', 'addresssfx', 'addresscity', 'addressstate', 'addresszip'],
      optional: ['addresssuite'],
    })) {
      if (ctx.scope.activeOnly && !/^active$/i.test(String(row.accountstatus || '').trim())) continue;
      const st = n.state(row.addressstate) || 'CA';
      if (st !== 'CA') continue;
      const id = String(row.accountkey || '').trim().replace(/\.0+$/, '').replace(/\s/g, '');
      const dba = n.clean(row.dbaname);
      const owner = n.clean(row.businessownername);
      const name = dba || owner;
      if (!id || !name || seen.has(id)) continue;
      seen.add(id);
      const isInd = looksLikeIndividualSoleProp(owner, dba, row.ownershiptype);
      const street = [row.addressno, row.addresspd, row.addressroad, row.addresssfx]
        .map((v) => String(v || '').trim()).filter(Boolean).join(' ');
      const formed = n.isoDate(row.datebusinessstart);
      const exp = n.isoDate(row.datecertexpiration);
      const naics = n.clean(row.naicscode);
      const more = await ctx.put({
        source_id: id,
        kind: 'registration',
        name: isInd ? name : (titleCase(name) || name),
        address: isInd ? null : street,
        address2: isInd ? null : row.addresssuite,
        city: titleCase(row.addresscity) || 'San Diego',
        state: 'CA',
        zipcode: cleanZip(row.addresszip),
        status: 'ACTIVE',
        valid_from: formed,
        valid_until: exp,
        is_individual: isInd,
        is_home_like: isInd || undefined,
        individual_credential: false,
        identifiers: { licence: id },
        facts: {
          registration: {
            entity_type: titleCase(row.naicsdescription) || 'Business registration',
            ...(formed ? { formed } : {}),
            ...(naics ? { naics } : {}),
          },
        },
        private_people: owner && dba && looksLikePersonName(owner) ? [{ name: owner, role: 'owner' }] : [],
      });
      if (!more) break;
      kept += 1;
    }
    ctx.rowsRead = kept;
  },
};

// ── 14. City of Berkeley, CA Active Business Licenses (~12.1k) ───────────────────────────────────────────────────────
const berkeleyBiz = {
  key: 'berkeley_biz',
  files: () => [{ role: 'active', name: 'berkeley-biz.csv', url: config.SOURCES.berkeley_biz.files.active.url }],
  async stage(ctx) {
    const { normalize: n } = ctx;
    const seen = new Set();
    let kept = 0;
    for await (const row of ctx.csvRows(ctx.file('active'), {
      label: 'Berkeley Active Business Licenses',
      columns: ['recordid', 'dba', 'b1businessname', 'busdesc', 'naics', 'busowntype',
        'b1fulladdress', 'b1situscity', 'b1situsstate', 'b1situszip'],
      optional: ['b1address1', 'b1address2', 'b1city', 'b1state', 'b1zip'],
    })) {
      const id = String(row.recordid || '').replace(/\s/g, '');
      const dba = n.clean(row.dba);
      const legal = n.clean(row.b1businessname);
      const name = dba || legal;
      if (!id || !name || seen.has(id)) continue;
      const st = n.state(row.b1situsstate || row.b1state) || 'CA';
      if (st !== 'CA') continue;
      seen.add(id);
      const isInd = looksLikeIndividualSoleProp(legal, dba, row.busowntype);
      const naicsMatch = /^(\d{2,6})/.exec(String(row.naics || '').trim());
      const more = await ctx.put({
        source_id: id,
        kind: 'registration',
        name: isInd ? name : (titleCase(name) || name),
        address: isInd ? null : (n.clean(row.b1fulladdress) || row.b1address1),
        address2: isInd ? null : row.b1address2,
        city: titleCase(row.b1situscity || row.b1city) || 'Berkeley',
        state: 'CA',
        zipcode: cleanZip(row.b1situszip || row.b1zip),
        status: 'ACTIVE',
        is_individual: isInd,
        is_home_like: isInd || undefined,
        individual_credential: false,
        identifiers: { licence: id },
        facts: {
          registration: {
            entity_type: titleCase(row.busdesc) || 'Business license',
            ...(naicsMatch ? { naics: naicsMatch[1] } : {}),
          },
        },
        private_people: [],
      });
      if (!more) break;
      kept += 1;
    }
    ctx.rowsRead = kept;
  },
};

// ── 15. NYC DCWP Active Business Licenses (~75k) ─────────────────────────────────────────────────────────────────────
const nycDcwp = {
  key: 'nyc_dcwp',
  files: () => [{ role: 'active', name: 'nyc-dcwp.csv', url: config.SOURCES.nyc_dcwp.files.active.url }],
  async stage(ctx) {
    const { normalize: n } = ctx;
    const seen = new Set();
    let kept = 0;
    for await (const row of ctx.csvRows(ctx.file('active'), {
      label: 'NYC DCWP Business Licenses',
      columns: ['licensenumber', 'businessname', 'dbatradename', 'businesscategory', 'licensestatus',
        'initialissuancedate', 'expirationdate', 'contactphone', 'buildingnumber', 'street1',
        'aptsuite', 'city', 'state', 'zipcode'],
    })) {
      const status = String(row.licensestatus || '').trim();
      if (ctx.scope.activeOnly && status && !/^active$/i.test(status)) continue;
      const st = n.state(row.state) || 'NY';
      if (st !== 'NY') continue;
      const id = String(row.licensenumber || '').replace(/\s/g, '');
      const dba = n.clean(row.dbatradename);
      const legal = n.clean(row.businessname);
      const name = dba || legal;
      if (!id || !name || seen.has(id)) continue;
      const exp = n.isoDate(row.expirationdate);
      if (ctx.scope.activeOnly && exp && exp < ctx.today) continue;
      seen.add(id);
      const isInd = looksLikeIndividualSoleProp(legal, dba);
      const street = [row.buildingnumber, row.street1].map((v) => String(v || '').trim()).filter(Boolean).join(' ');
      const formed = n.isoDate(row.initialissuancedate);
      const more = await ctx.put({
        source_id: id,
        kind: 'registration',
        name: isInd ? name : (titleCase(name) || name),
        address: isInd ? null : street,
        address2: isInd ? null : row.aptsuite,
        city: titleCase(row.city) || 'New York',
        state: 'NY',
        zipcode: cleanZip(row.zipcode),
        phone: row.contactphone,
        status: 'ACTIVE',
        valid_from: formed,
        valid_until: exp,
        is_individual: isInd,
        is_home_like: isInd || undefined,
        individual_credential: false,
        identifiers: { licence: id },
        facts: {
          registration: {
            entity_type: titleCase(row.businesscategory) || 'Business license',
            ...(formed ? { formed } : {}),
          },
        },
        private_people: [],
      });
      if (!more) break;
      kept += 1;
    }
    ctx.rowsRead = kept;
  },
};

// ── 16. NYC DOHMH Restaurant Inspections (~31.5k unique restaurants, aggregated server-side) ─────────────────────────
const nycFood = {
  key: 'nyc_food',
  files: () => [{
    role: 'inspections',
    name: 'nyc-food.json',
    async fetch(dest) {
      const params = new URLSearchParams({
        $select: 'camis,max(dba) as dba,max(boro) as boro,max(building) as building,max(street) as street,'
          + 'max(zipcode) as zipcode,max(phone) as phone,max(cuisine_description) as cuisine,'
          + 'max(inspection_date) as last_date,max(grade) as grade,max(latitude) as lat,max(longitude) as lng',
        $group: 'camis',
        $limit: '60000',
      });
      const res = await fetch(`${config.SOURCES.nyc_food.files.inspections.url}?${params.toString()}`, {
        headers: { 'User-Agent': 'PantopusCatalog/1.0' },
        signal: AbortSignal.timeout(90000),
      });
      if (!res.ok) throw new Error(`NYC food SoQL HTTP ${res.status}`);
      fs.writeFileSync(dest, Buffer.from(await res.arrayBuffer()));
    },
  }],
  async stage(ctx) {
    const { normalize: n } = ctx;
    const cutoff = new Date(Date.now() - 3 * 365 * 86400000).toISOString().slice(0, 10);
    const rows = JSON.parse(fs.readFileSync(ctx.file('inspections'), 'utf8'));
    let kept = 0;
    for (const row of Array.isArray(rows) ? rows : []) {
      const id = String(row.camis || '').replace(/\s/g, '');
      const name = n.clean(row.dba);
      if (!id || !name) continue;
      const rawDate = n.isoDate(row.last_date);
      // NYC DOHMH writes 1900-01-01 for newly permitted establishments awaiting their first inspection.
      const date = rawDate && rawDate !== '1900-01-01' ? rawDate : null;
      if (ctx.scope.activeOnly && date && date < cutoff) continue;
      const street = [row.building, row.street].map((v) => String(v || '').trim()).filter(Boolean).join(' ');
      const boro = n.clean(row.boro);
      const city = boro && /^manhattan$/i.test(boro) ? 'New York' : (titleCase(boro) || 'New York');
      const more = await ctx.put({
        source_id: id,
        kind: 'registration',
        name: titleCase(name) || name,
        // Not yet inspected is not yet open.
        permit: date ? { types: ['Restaurant'], lat: row.lat, lng: row.lng } : null,
        address: street,
        city,
        state: 'NY',
        zipcode: cleanZip(row.zipcode),
        phone: row.phone,
        status: 'ACTIVE',
        source_updated_at: date,
        is_individual: false,
        is_home_like: false,
        identifiers: { licence: `NYC${id}` },
        facts: {
          registration: { entity_type: 'Food establishment' },
          ...(date ? { inspection: { last_date: date, ...(n.clean(row.grade) ? { result: `Grade ${n.clean(row.grade)}` } : {}) } } : {}),
        },
        private_people: [],
      });
      if (!more) break;
      kept += 1;
    }
    ctx.rowsRead = kept;
  },
};

// ── 17. City of Tacoma, WA Active Business Licenses (~22k, excluding rideshare/TNC drivers) ──────────────────────────
const TACOMA_WHERE = "NAICS_Code <> '485310' OR NAICS_Code IS NULL";
const TACOMA_FIELDS = 'OBJECTID,License_Number,Business_Name,Trade_Name,Business_Open_Date,NAICS_Code,NAICS_Code_Description,'
  + 'Site_Street,Site_Unit_Number,Site_City,Site_State,Site_Zip_Code,Mailing_Street,Mailing_Unit_Number,Mailing_City,Mailing_State,Mailing_Zip_Code';

const tacomaBiz = {
  key: 'tacoma_biz',
  files: () => [{
    role: 'active',
    name: 'tacoma-biz.ndjson',
    fetch: (dest) => arcgisQueryToFile({
      url: config.SOURCES.tacoma_biz.files.active.url,
      where: TACOMA_WHERE,
      outFields: TACOMA_FIELDS,
      oidField: 'OBJECTID',
      pageSize: 2000,
      maxPages: 40,
      dest,
      label: 'Tacoma Business Licenses',
    }),
  }],
  async stage(ctx) {
    const { normalize: n } = ctx;
    const seen = new Set();
    let kept = 0;
    const rl = readline.createInterface({ input: fs.createReadStream(ctx.file('active'), { encoding: 'utf8' }), crlfDelay: Infinity });
    for await (const line of rl) {
      if (!line) continue;
      const row = JSON.parse(line);
      const id = String(row.License_Number || '').replace(/\s/g, '');
      const dba = n.clean(row.Trade_Name);
      const legal = n.clean(row.Business_Name);
      const name = dba || legal;
      if (!id || !name || seen.has(id)) continue;
      if (/^tnc\s*driver$/i.test(name)) continue;
      const st = n.state(row.Site_State || row.Mailing_State) || 'WA';
      if (st !== 'WA') continue;
      seen.add(id);
      const isInd = looksLikeIndividualSoleProp(legal, dba);
      const openDate = row.Business_Open_Date ? n.isoDate(String(row.Business_Open_Date).replace(/\//g, '-')) : null;
      const naicsDesc = n.clean(String(row.NAICS_Code_Description || '').replace(/\s*\([^)]*\)\s*$/, ''));
      const more = await ctx.put({
        source_id: id,
        kind: 'registration',
        name: isInd ? name : (titleCase(name) || name),
        address: isInd ? null : (n.clean(row.Site_Street) || row.Mailing_Street),
        address2: isInd ? null : (n.clean(row.Site_Unit_Number) || row.Mailing_Unit_Number),
        city: titleCase(row.Site_City || row.Mailing_City) || 'Tacoma',
        state: 'WA',
        zipcode: cleanZip(row.Site_Zip_Code || row.Mailing_Zip_Code),
        status: 'ACTIVE',
        valid_from: openDate,
        is_individual: isInd,
        is_home_like: isInd || undefined,
        individual_credential: false,
        identifiers: { licence: id },
        facts: {
          registration: {
            entity_type: titleCase(naicsDesc) || 'Business license',
            ...(openDate ? { formed: openDate } : {}),
            ...(n.clean(row.NAICS_Code) ? { naics: n.clean(row.NAICS_Code) } : {}),
          },
        },
        private_people: [],
      });
      if (!more) break;
      kept += 1;
    }
    ctx.rowsRead = kept;
  },
};

// ── 18. City of Las Vegas Active Business Licenses (~60k NV businesses) ──────────────────────────────────────────────
const LV_FIELDS = 'ObjectId,License__,Business_Name,Type_of_Business,Address,Zip_Code,Phone';

const lasvegasBiz = {
  key: 'lasvegas_biz',
  files: () => [{
    role: 'active',
    name: 'lasvegas-biz.ndjson',
    fetch: (dest) => arcgisQueryToFile({
      url: config.SOURCES.lasvegas_biz.files.active.url,
      where: "Status='Active'",
      outFields: LV_FIELDS,
      oidField: 'ObjectId',
      pageSize: 1000,
      maxPages: 120,
      dest,
      label: 'Las Vegas Business Licenses',
    }),
  }],
  async stage(ctx) {
    const { normalize: n } = ctx;
    const seen = new Set();
    let kept = 0;
    const rl = readline.createInterface({ input: fs.createReadStream(ctx.file('active'), { encoding: 'utf8' }), crlfDelay: Infinity });
    for await (const line of rl) {
      if (!line) continue;
      const row = JSON.parse(line);
      const id = String(row.License__ || row.ObjectId || '').replace(/\s/g, '');
      const name = n.clean(row.Business_Name);
      if (!id || !name || seen.has(id)) continue;
      seen.add(id);
      const isInd = looksLikeIndividualSoleProp(name, null);
      const more = await ctx.put({
        source_id: id,
        kind: 'registration',
        name: isInd ? name : (titleCase(name) || name),
        address: isInd ? null : row.Address,
        city: 'Las Vegas',
        state: 'NV',
        zipcode: cleanZip(row.Zip_Code),
        phone: row.Phone,
        status: 'ACTIVE',
        is_individual: isInd,
        is_home_like: isInd || undefined,
        individual_credential: false,
        identifiers: { licence: id },
        facts: { registration: { entity_type: titleCase(row.Type_of_Business) || 'Business license' } },
        private_people: [],
      });
      if (!more) break;
      kept += 1;
    }
    ctx.rowsRead = kept;
  },
};

// ── 19. City of Tucson, AZ Active Business Licenses (~31.6k) ─────────────────────────────────────────────────────────
const TUCSON_FIELDS = 'OBJECTID,ACC_NUM,ACC_NAME,NAIC_CODE,NAIC_DESC,DT_START,FULLADDRESS,APT,CITY,STATE,ZIP_CODE,HOME_OCCUPATION,OWN_TYPE';

const tucsonBiz = {
  key: 'tucson_biz',
  files: () => [{
    role: 'active',
    name: 'tucson-biz.ndjson',
    fetch: (dest) => arcgisQueryToFile({
      url: config.SOURCES.tucson_biz.files.active.url,
      where: "LIC_STATUS LIKE 'Active%'",
      outFields: TUCSON_FIELDS,
      oidField: 'OBJECTID',
      pageSize: 2000,
      maxPages: 50,
      dest,
      label: 'Tucson Business Licenses',
    }),
  }],
  async stage(ctx) {
    const { normalize: n } = ctx;
    const msToIso = (ms) => (typeof ms === 'number' && Number.isFinite(ms) ? new Date(ms).toISOString().slice(0, 10) : null);
    const seen = new Set();
    let kept = 0;
    const rl = readline.createInterface({ input: fs.createReadStream(ctx.file('active'), { encoding: 'utf8' }), crlfDelay: Infinity });
    for await (const line of rl) {
      if (!line) continue;
      const row = JSON.parse(line);
      const id = String(row.ACC_NUM || '').replace(/\s/g, '');
      const name = n.clean(row.ACC_NAME);
      if (!id || !name || seen.has(id)) continue;
      const st = n.state(row.STATE) || 'AZ';
      if (st !== 'AZ') continue;
      seen.add(id);
      const homeFlag = /^t|true|y|yes|1$/i.test(String(row.HOME_OCCUPATION || '').trim());
      const isInd = looksLikeIndividualSoleProp(name, null, row.OWN_TYPE);
      const formed = msToIso(row.DT_START);
      const naicsDesc = n.clean(String(row.NAIC_DESC || '').replace(/\s*\([^)]*$/, ''));
      const more = await ctx.put({
        source_id: id,
        kind: 'registration',
        name: isInd ? name : (titleCase(name) || name),
        address: (isInd || homeFlag) ? null : row.FULLADDRESS,
        address2: (isInd || homeFlag) ? null : row.APT,
        city: titleCase(row.CITY) || 'Tucson',
        state: 'AZ',
        zipcode: cleanZip(row.ZIP_CODE),
        status: 'ACTIVE',
        valid_from: formed,
        is_individual: isInd,
        is_home_like: homeFlag || isInd || undefined,
        individual_credential: false,
        identifiers: { licence: id },
        facts: {
          registration: {
            entity_type: titleCase(naicsDesc) || 'Business license',
            ...(formed ? { formed } : {}),
            ...(n.clean(row.NAIC_CODE) ? { naics: n.clean(row.NAIC_CODE) } : {}),
          },
        },
        private_people: [],
      });
      if (!more) break;
      kept += 1;
    }
    ctx.rowsRead = kept;
  },
};

// ── 20. City of Philadelphia Active Commercial Business Licenses (~15k, excluding rentals/vacant/dumpsters) ──────────
const PHILLY_SQL = 'SELECT licensenum,licensetype,legalname,business_name,legalentitytype,address,unit_num,zip,initialissuedate,expirationdate '
  + "FROM business_licenses WHERE licensestatus='Active' "
  + "AND licensetype NOT IN ('Rental','Vacant Residential Property / Lot','Dumpster License - Private Property','Dumpster License - Public ROW','High Rise')";

const phillyBiz = {
  key: 'philly_biz',
  files: () => [{
    role: 'active',
    name: 'philly-biz.csv',
    url: `${config.SOURCES.philly_biz.files.active.url}?${new URLSearchParams({ format: 'csv', q: PHILLY_SQL }).toString()}`,
  }],
  async stage(ctx) {
    const { normalize: n } = ctx;
    const seen = new Set();
    let kept = 0;
    for await (const row of ctx.csvRows(ctx.file('active'), {
      label: 'Philadelphia Commercial Business Licenses',
      columns: ['licensenum', 'licensetype', 'legalname', 'businessname', 'legalentitytype',
        'address', 'unitnum', 'zip', 'initialissuedate', 'expirationdate'],
    })) {
      const id = String(row.licensenum || '').replace(/\s/g, '');
      const dba = n.clean(row.businessname);
      const legal = n.clean(row.legalname);
      const name = dba || legal;
      if (!id || !name || seen.has(id)) continue;
      seen.add(id);
      const isSole = /indiv/i.test(String(row.legalentitytype || ''));
      const isInd = looksLikeIndividualSoleProp(legal, dba, row.legalentitytype);
      const formed = n.isoDate(row.initialissuedate);
      const exp = n.isoDate(row.expirationdate);
      const more = await ctx.put({
        source_id: id,
        kind: 'registration',
        name: isInd ? name : (titleCase(name) || name),
        address: isInd ? null : row.address,
        address2: isInd ? null : row.unitnum,
        city: 'Philadelphia',
        state: 'PA',
        zipcode: cleanZip(row.zip),
        status: 'ACTIVE',
        valid_from: formed,
        valid_until: exp,
        is_individual: isInd,
        is_home_like: isInd || undefined,
        individual_credential: false,
        identifiers: { licence: id },
        facts: {
          registration: {
            entity_type: titleCase(row.licensetype) || 'Business license',
            ...(formed ? { formed } : {}),
          },
        },
        private_people: isSole && legal && dba && legal.toLowerCase() !== dba.toLowerCase() ? [{ name: legal, role: 'owner' }] : [],
      });
      if (!more) break;
      kept += 1;
    }
    ctx.rowsRead = kept;
  },
};

// ── 21. City of Norfolk, VA Active Business Licenses (~10.6k) ────────────────────────────────────────────────────────
const norfolkBiz = {
  key: 'norfolk_biz',
  files: () => [{ role: 'active', name: 'norfolk-biz.csv', url: config.SOURCES.norfolk_biz.files.active.url }],
  async stage(ctx) {
    const { normalize: n } = ctx;
    const seen = new Set();
    let kept = 0;
    for await (const row of ctx.csvRows(ctx.file('active'), {
      label: 'Norfolk VA Business Licenses',
      columns: ['tradingasname', 'naics', 'primaryowner', 'locationaddress', 'businessopeneddate'],
    })) {
      const dba = n.clean(row.tradingasname);
      const owner = n.clean(row.primaryowner);
      const name = dba || owner;
      if (!name) continue;
      const rawAddr = n.clean(row.locationaddress) || '';
      const zipMatch = /\b(\d{5})(?:-\d{4})?\s*$/.exec(rawAddr);
      const zip = zipMatch ? zipMatch[1] : null;
      const street = zipMatch ? rawAddr.slice(0, zipMatch.index).replace(/[,\s]+$/, '') : rawAddr;
      const hash = crypto.createHash('sha1').update(`${name.toLowerCase()}|${street.toLowerCase()}|${zip || ''}`).digest('hex').slice(0, 12);
      const id = `NFK${hash.toUpperCase()}`;
      if (seen.has(id)) continue;
      seen.add(id);
      const isInd = looksLikeIndividualSoleProp(owner, dba);
      const formed = n.isoDate(row.businessopeneddate);
      const more = await ctx.put({
        source_id: id,
        kind: 'registration',
        name: isInd ? name : (titleCase(name) || name),
        address: isInd ? null : street,
        city: 'Norfolk',
        state: 'VA',
        zipcode: zip,
        status: 'ACTIVE',
        valid_from: formed,
        is_individual: isInd,
        is_home_like: isInd || undefined,
        individual_credential: false,
        identifiers: { licence: id },
        facts: {
          registration: {
            entity_type: titleCase(row.naics) || 'Business license',
            ...(formed ? { formed } : {}),
          },
        },
        private_people: owner && dba && looksLikePersonName(owner) ? [{ name: owner, role: 'owner' }] : [],
      });
      if (!more) break;
      kept += 1;
    }
    ctx.rowsRead = kept;
  },
};

// ── 22. Delaware Food Establishment Inspections (Public Domain, ~3.5k unique) ────────────────────────────────────────
const deFood = {
  key: 'de_food',
  files: () => [{ role: 'inspections', name: 'de-food.csv', url: config.SOURCES.de_food.files.inspections.url }],
  async stage(ctx) {
    const { normalize: n } = ctx;
    const cutoff = new Date(Date.now() - 3 * 365 * 86400000).toISOString().slice(0, 10);
    const latest = new Map();
    for await (const row of ctx.csvRows(ctx.file('inspections'), {
      label: 'Delaware Food Inspections',
      columns: ['foodestablishmentname', 'foodestablishmentstreetaddress', 'foodestablishmentcity',
        'foodestablishmentzipcode', 'inspectiondate'],
      optional: ['geocodedlocation'],
    })) {
      const name = n.clean(row.foodestablishmentname);
      const street = n.clean(row.foodestablishmentstreetaddress) || '';
      const zip = cleanZip(row.foodestablishmentzipcode);
      if (!name) continue;
      const key = `${name.toLowerCase()}|${street.toLowerCase()}|${zip}`;
      const date = n.isoDate(row.inspectiondate) || '';
      const prev = latest.get(key);
      if (!prev || date >= prev.date) {
        latest.set(key, { key, name, street, city: row.foodestablishmentcity, zip, date, point: /\((-?[\d.]+), (-?[\d.]+)\)\s*$/.exec(row.geocodedlocation) });
      }
    }
    let kept = 0;
    for (const item of latest.values()) {
      if (ctx.scope.activeOnly && item.date && item.date < cutoff) continue;
      const id = `DEF${crypto.createHash('sha1').update(item.key).digest('hex').slice(0, 12).toUpperCase()}`;
      const more = await ctx.put({
        source_id: id,
        kind: 'registration',
        name: titleCase(item.name) || item.name,
        permit: { types: ['Food establishment'], lat: item.point?.[1], lng: item.point?.[2] },
        address: item.street,
        city: titleCase(item.city),
        state: 'DE',
        zipcode: item.zip,
        status: 'ACTIVE',
        source_updated_at: item.date || null,
        is_individual: false,
        is_home_like: false,
        identifiers: { licence: id },
        facts: {
          registration: { entity_type: 'Food establishment' },
          ...(item.date ? { inspection: { last_date: item.date } } : {}),
        },
        private_people: [],
      });
      if (!more) break;
      kept += 1;
    }
    ctx.rowsRead = kept;
  },
};

// ── 23. Prince George's County, MD Food Establishment Inspections (~3.5k unique) ─────────────────────────────────────
const pgcFood = {
  key: 'pgc_food',
  files: () => [{ role: 'inspections', name: 'pgc-food.csv', url: config.SOURCES.pgc_food.files.inspections.url }],
  async stage(ctx) {
    const { normalize: n } = ctx;
    const cutoff = new Date(Date.now() - 3 * 365 * 86400000).toISOString().slice(0, 10);
    const cleanField = (v) => {
      const s = n.clean(v);
      return !s || /^-+$/.test(s) ? null : s;
    };
    const latest = new Map();
    for await (const row of ctx.csvRows(ctx.file('inspections'), {
      label: "Prince George's County Food Inspections",
      columns: ['establishmentid', 'name', 'category', 'inspectiondate', 'inspectionresults',
        'city', 'state', 'zip', 'addressline1'],
      optional: ['addressline2'],
    })) {
      const id = String(row.establishmentid || '').replace(/\s/g, '');
      const name = cleanField(row.name);
      if (!id || !name) continue;
      const st = n.state(row.state) || 'MD';
      if (st !== 'MD') continue;
      const date = n.isoDate(row.inspectiondate) || '';
      const prev = latest.get(id);
      if (!prev || date >= prev.date) {
        latest.set(id, {
          id,
          name,
          date,
          result: cleanField(row.inspectionresults),
          street: cleanField(row.addressline1),
          addr2: cleanField(row.addressline2),
          city: cleanField(row.city),
          zip: cleanZip(row.zip),
        });
      }
    }
    let kept = 0;
    for (const item of latest.values()) {
      if (ctx.scope.activeOnly && item.date && item.date < cutoff) continue;
      const more = await ctx.put({
        source_id: `PGC${item.id}`,
        kind: 'registration',
        name: titleCase(item.name) || item.name,
        address: item.street,
        address2: item.addr2,
        city: titleCase(item.city),
        state: 'MD',
        zipcode: item.zip,
        status: 'ACTIVE',
        source_updated_at: item.date || null,
        is_individual: false,
        is_home_like: false,
        identifiers: { licence: `PGC${item.id}` },
        facts: {
          registration: { entity_type: 'Food establishment' },
          ...(item.date ? { inspection: { last_date: item.date, ...(item.result ? { result: item.result } : {}) } } : {}),
        },
        private_people: [],
      });
      if (!more) break;
      kept += 1;
    }
    ctx.rowsRead = kept;
  },
};

// ── 24. East Baton Rouge Parish, LA Food Inspections (Public Domain, ~3k–6k unique) ──────────────────────────────────
const brlaFood = {
  key: 'brla_food',
  files: () => [{ role: 'inspections', name: 'brla-food.csv', url: config.SOURCES.brla_food.files.inspections.url }],
  async stage(ctx) {
    const { normalize: n } = ctx;
    const cutoff = new Date(Date.now() - 3 * 365 * 86400000).toISOString().slice(0, 10);
    const latest = new Map();
    for await (const row of ctx.csvRows(ctx.file('inspections'), {
      label: 'East Baton Rouge Food Inspections',
      columns: ['permitid', 'permitteename', 'fulladdress', 'inspectiondate'],
    })) {
      const id = String(row.permitid || '').replace(/\s/g, '');
      const name = n.clean(row.permitteename);
      if (!id || !name) continue;
      const date = n.isoDate(row.inspectiondate) || '';
      const prev = latest.get(id);
      if (!prev || date >= prev.date) {
        const rawAddr = String(row.fulladdress || '').trim();
        const firstLine = rawAddr.split(/\r?\n/)[0].trim();
        const zipMatch = /\b(\d{5})(?:-\d{4})?\b/.exec(rawAddr);
        latest.set(id, {
          id,
          name,
          street: firstLine.replace(/\s+Baton Rouge,?\s+LA\b.*$/i, '').trim(),
          zip: zipMatch ? zipMatch[1] : null,
          date,
        });
      }
    }
    let kept = 0;
    for (const item of latest.values()) {
      if (ctx.scope.activeOnly && item.date && item.date < cutoff) continue;
      const more = await ctx.put({
        source_id: `BRLAF${item.id}`,
        kind: 'registration',
        name: titleCase(item.name) || item.name,
        address: item.street,
        city: 'Baton Rouge',
        state: 'LA',
        zipcode: item.zip,
        status: 'ACTIVE',
        source_updated_at: item.date || null,
        is_individual: false,
        is_home_like: false,
        identifiers: { licence: `BRLAF${item.id}` },
        facts: {
          registration: { entity_type: 'Food establishment' },
          ...(item.date ? { inspection: { last_date: item.date } } : {}),
        },
        private_people: [],
      });
      if (!more) break;
      kept += 1;
    }
    ctx.rowsRead = kept;
  },
};

// ── 25. Fairfax County, VA Permitted Food Establishments (~3.6k active) ──────────────────────────────────────────────
const FAIRFAX_WHERE = "ESTABLISHMENT_STATUS='Active' AND CATEGORY_TYPE NOT IN ('Public School Food Service','Jail Food Service','Group Home Food Service','Vending')";
const FAIRFAX_FIELDS = 'OBJECTID,RECORDID,ESTABLISHMENT_NAME,PERMIT_ADDRESS,PERMIT_CITY,PERMIT_STATE,PERMIT_ZIP,CATEGORY_TYPE,PERMIT_ISSUE_DATE,PERMIT_EXPIRATION_DATE,LAST_INSPECTION_DATE';

const fairfaxFood = {
  key: 'fairfax_food',
  files: () => [{
    role: 'permits',
    name: 'fairfax-food.ndjson',
    fetch: (dest) => arcgisQueryToFile({
      url: config.SOURCES.fairfax_food.files.permits.url,
      where: FAIRFAX_WHERE,
      outFields: FAIRFAX_FIELDS,
      oidField: 'OBJECTID',
      pageSize: 2000,
      maxPages: 15,
      points: true,
      dest,
      label: 'Fairfax County Food Establishments',
    }),
  }],
  async stage(ctx) {
    const { normalize: n } = ctx;
    const msToIso = (ms) => (typeof ms === 'number' && Number.isFinite(ms) ? new Date(ms).toISOString().slice(0, 10) : null);
    const seen = new Set();
    let kept = 0;
    const rl = readline.createInterface({ input: fs.createReadStream(ctx.file('permits'), { encoding: 'utf8' }), crlfDelay: Infinity });
    for await (const line of rl) {
      if (!line) continue;
      const row = JSON.parse(line);
      const id = String(row.RECORDID || row.OBJECTID || '').replace(/\s/g, '');
      const name = n.clean(row.ESTABLISHMENT_NAME);
      if (!id || !name || seen.has(id)) continue;
      const st = n.state(row.PERMIT_STATE) || 'VA';
      if (st !== 'VA') continue;
      seen.add(id);
      const lastDate = msToIso(row.LAST_INSPECTION_DATE);
      const more = await ctx.put({
        source_id: id,
        kind: 'registration',
        name: titleCase(name) || name,
        permit: { types: [row.CATEGORY_TYPE], lat: row.point_lat, lng: row.point_lng },
        address: row.PERMIT_ADDRESS,
        city: titleCase(row.PERMIT_CITY) || 'Fairfax',
        state: 'VA',
        zipcode: cleanZip(row.PERMIT_ZIP),
        status: 'ACTIVE',
        valid_from: msToIso(row.PERMIT_ISSUE_DATE),
        valid_until: msToIso(row.PERMIT_EXPIRATION_DATE),
        source_updated_at: lastDate,
        is_individual: false,
        is_home_like: false,
        identifiers: { licence: id },
        facts: {
          registration: { entity_type: 'Food establishment' },
          ...(lastDate ? { inspection: { last_date: lastDate } } : {}),
        },
        private_people: [],
      });
      if (!more) break;
      kept += 1;
    }
    ctx.rowsRead = kept;
  },
};

// ── 26. Louisville Metro, KY Permitted Food Service Establishments (~3.4k active) ────────────────────────────────────
const LOUISVILLE_FIELDS = 'ObjectId,permit_number,premise_name,premise_address,premise_city,premise_state,premise_zip,facility_type_description,subtype_description,opening_date';

const louisvilleFood = {
  key: 'louisville_food',
  files: () => [{
    role: 'permits',
    name: 'louisville-food.ndjson',
    fetch: (dest) => arcgisQueryToFile({
      url: config.SOURCES.louisville_food.files.permits.url,
      where: '1=1',
      outFields: LOUISVILLE_FIELDS,
      oidField: 'ObjectId',
      pageSize: 1000,
      maxPages: 15,
      dest,
      label: 'Louisville Food Establishments',
    }),
  }],
  async stage(ctx) {
    const { normalize: n } = ctx;
    const msToIso = (ms) => (typeof ms === 'number' && Number.isFinite(ms) ? new Date(ms).toISOString().slice(0, 10) : null);
    const seen = new Set();
    let kept = 0;
    const rl = readline.createInterface({ input: fs.createReadStream(ctx.file('permits'), { encoding: 'utf8' }), crlfDelay: Infinity });
    for await (const line of rl) {
      if (!line) continue;
      const row = JSON.parse(line);
      if (/\b(school|jail|correctional)\b/i.test(String(row.subtype_description || ''))) continue;
      const id = String(row.permit_number || row.ObjectId || '').replace(/\s/g, '');
      const name = n.clean(row.premise_name);
      if (!id || !name || seen.has(id)) continue;
      const st = n.state(row.premise_state) || 'KY';
      if (st !== 'KY') continue;
      seen.add(id);
      const formed = typeof row.opening_date === 'number' ? msToIso(row.opening_date) : n.isoDate(row.opening_date);
      const more = await ctx.put({
        source_id: `LOU${id}`,
        kind: 'registration',
        name: titleCase(name) || name,
        permit: { types: [row.subtype_description] },
        address: row.premise_address,
        city: titleCase(row.premise_city) || 'Louisville',
        state: 'KY',
        zipcode: cleanZip(row.premise_zip),
        status: 'ACTIVE',
        valid_from: formed,
        is_individual: false,
        is_home_like: false,
        identifiers: { licence: `LOU${id}` },
        facts: { registration: { entity_type: 'Food establishment' } },
        private_people: [],
      });
      if (!more) break;
      kept += 1;
    }
    ctx.rowsRead = kept;
  },
};

// ── 27. City of Chicago Active Business Licenses (~53k active; disclaimer on /about/data-sources) ────────────────────
// The city writes a floor as a bare "1ST" after the street: "3053 N CALIFORNIA AVE 1ST".
const chicagoStreet = (street) => String(street || '').trim()
  .replace(/( (?:ST|AVE|BLVD|RD|DR|PL|PKWY|WAY|CT|LN|TER|PLZ|HWY)) (\d{1,2})(?:ST|ND|RD|TH)$/i, '$1 FL $2');

// What a licence holder does somewhere else, or in somebody else's kitchen: no storefront at the address.
const CHICAGO_AWAY = /shared kitchen|mobile food|peddler|caterer|pop-up|special event|wholesale food/i;

const chicagoBiz = {
  key: 'chicago_biz',
  files: () => [{ role: 'active', name: 'chicago-biz.csv', url: config.SOURCES.chicago_biz.files.active.url }],
  async stage(ctx) {
    const { normalize: n } = ctx;
    // One row per place (account and site), whatever order its licences come in: a place's id must not change when it
    // adds a licence or lets one go.
    const places = new Map();
    for await (const row of ctx.csvRows(ctx.file('active'), {
      label: 'Chicago Active Business Licenses',
      columns: ['accountnumber', 'sitenumber', 'legalname', 'doingbusinessasname', 'address', 'city', 'state',
        'zipcode', 'licensedescription', 'businessactivity', 'licensenumber', 'licensetermstartdate',
        'licensetermexpirationdate', 'licensestatus'],
      optional: ['latitude', 'longitude'],
    })) {
      if (ctx.scope.activeOnly && String(row.licensestatus || '').trim().toUpperCase() !== 'AAI') continue;
      const st = n.state(row.state) || 'IL';
      if (st !== 'IL') continue;
      const acct = String(row.accountnumber || '').replace(/\s/g, '');
      const lic = String(row.licensenumber || '').replace(/\s/g, '');
      if (!acct && !lic) continue;
      const exp = n.isoDate(row.licensetermexpirationdate);
      if (ctx.scope.activeOnly && exp && exp < ctx.today) continue;
      const key = acct ? `CHI${acct}-${String(row.sitenumber || '').replace(/\s/g, '') || '1'}` : `CHI${lic}`;
      if (!places.has(key)) places.set(key, []);
      places.get(key).push({ ...row, lic, exp, since: n.isoDate(row.licensetermstartdate) });
    }
    let kept = 0;
    for (const [key, rows] of places) {
      rows.sort((a, b) => (Number(a.lic) - Number(b.lic)) || a.lic.localeCompare(b.lic));
      const [row] = rows;
      const dba = n.clean(row.doingbusinessasname);
      const legal = n.clean(row.legalname);
      const name = dba || legal;
      if (!name) continue;
      const isInd = looksLikeIndividualSoleProp(legal, dba, null);
      const formed = rows.map((r) => r.since).filter(Boolean).sort()[0] || null;
      const kinds = rows.map((r) => n.clean(r.licensedescription)).filter(Boolean);
      const more = await ctx.put({
        source_id: key,
        kind: 'registration',
        name: isInd ? name : (titleCase(name) || name),
        permit: isInd || kinds.some((kind) => CHICAGO_AWAY.test(kind)) ? null : { types: kinds, lat: row.latitude, lng: row.longitude },
        address: isInd ? null : chicagoStreet(row.address),
        city: titleCase(row.city) || 'Chicago',
        state: 'IL',
        zipcode: cleanZip(row.zipcode),
        status: 'ACTIVE',
        valid_from: formed,
        valid_until: rows.map((r) => r.exp).filter(Boolean).sort().pop() || null,
        is_individual: isInd,
        is_home_like: isInd || undefined,
        individual_credential: false,
        identifiers: { licence: row.lic || null },
        facts: {
          registration: {
            entity_type: titleCase(row.licensedescription || row.businessactivity) || 'Business license',
            ...(formed ? { formed } : {}),
          },
        },
        private_people: [],
      });
      if (!more) break;
      kept += 1;
    }
    ctx.rowsRead = kept;
  },
};

// ── 28. City of Chicago Food Inspections (~18k+ unique active; disclaimer on /about/data-sources) ────────────────────
const chicagoFood = {
  key: 'chicago_food',
  files: () => [{ role: 'inspections', name: 'chicago-food.csv', url: config.SOURCES.chicago_food.files.inspections.url }],
  async stage(ctx) {
    const { normalize: n } = ctx;
    const cutoff = new Date(Date.now() - 3 * 365 * 86400000).toISOString().slice(0, 10);
    const latest = new Map();
    for await (const row of ctx.csvRows(ctx.file('inspections'), {
      label: 'Chicago Food Inspections',
      columns: ['dbaname', 'akaname', 'license', 'facilitytype', 'address', 'city', 'state', 'zip',
        'inspectiondate', 'results'],
      optional: ['latitude', 'longitude'],
    })) {
      const st = n.state(row.state) || 'IL';
      if (st !== 'IL') continue;
      const name = n.clean(row.akaname) || n.clean(row.dbaname);
      const street = n.clean(row.address) || '';
      const zip = cleanZip(row.zip);
      if (!name) continue;
      const lic = String(row.license || '').replace(/\s/g, '');
      const key = lic && lic !== '0' ? `lic:${lic}` : `loc:${name.toLowerCase()}|${street.toLowerCase()}|${zip}`;
      const date = n.isoDate(row.inspectiondate) || '';
      const prev = latest.get(key);
      if (!prev || date >= prev.date) {
        const result = n.clean(row.results) || '';
        latest.set(key, {
          key,
          id: lic && lic !== '0' ? `CHI${lic}` : `CHI${crypto.createHash('sha1').update(key).digest('hex').slice(0, 12).toUpperCase()}`,
          name,
          street,
          city: row.city,
          zip,
          date,
          result,
          type: n.clean(row.facilitytype),
          lat: row.latitude,
          lng: row.longitude,
          closed: /out of business/i.test(result),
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
        permit: { types: [item.type], lat: item.lat, lng: item.lng },
        address: item.street,
        city: titleCase(item.city) || 'Chicago',
        state: 'IL',
        zipcode: item.zip,
        status: item.closed ? 'CLOSED' : 'ACTIVE',
        source_updated_at: item.date || null,
        is_individual: false,
        is_home_like: false,
        identifiers: { licence: item.id },
        facts: {
          registration: { entity_type: 'Food establishment' },
          ...(item.date ? { inspection: { last_date: item.date, ...(item.result ? { result: item.result } : {}) } } : {}),
        },
        private_people: [],
      });
      if (!more) break;
      kept += 1;
    }
    ctx.rowsRead = kept;
  },
};

// ── 29. DC ABRA Active Alcohol Licenses (~2.3k, CC0) ─────────────────────────────────────────────────────────────────
const DC_ALCOHOL_FIELDS = 'OBJECTID,LICENSE,APPLICANT,TRADE_NAME,ADDRESS,ZIPCODE,STATUS,TYPE,LATITUDE,LONGITUDE';

const dcAlcohol = {
  key: 'dc_alcohol',
  files: () => [{
    role: 'active',
    name: 'dc-alcohol.ndjson',
    fetch: (dest) => arcgisQueryToFile({
      url: config.SOURCES.dc_alcohol.files.active.url,
      where: "STATUS='Active'",
      outFields: DC_ALCOHOL_FIELDS,
      oidField: 'OBJECTID',
      pageSize: 2000,
      maxPages: 10,
      dest,
      label: 'DC Alcohol Licenses',
    }),
  }],
  async stage(ctx) {
    const { normalize: n } = ctx;
    const seen = new Set();
    let kept = 0;
    const rl = readline.createInterface({ input: fs.createReadStream(ctx.file('active'), { encoding: 'utf8' }), crlfDelay: Infinity });
    for await (const line of rl) {
      if (!line) continue;
      const row = JSON.parse(line);
      const id = String(row.LICENSE || row.OBJECTID || '').replace(/\s/g, '');
      const name = n.clean(row.TRADE_NAME) || n.clean(row.APPLICANT);
      if (!id || !name || seen.has(id)) continue;
      seen.add(id);
      const more = await ctx.put({
        source_id: id,
        kind: 'liquor_licence',
        name: titleCase(name) || name,
        permit: { types: [row.TYPE], lat: row.LATITUDE, lng: row.LONGITUDE },
        address: row.ADDRESS,
        city: 'Washington',
        state: 'DC',
        zipcode: cleanZip(row.ZIPCODE),
        status: 'ACTIVE',
        is_individual: false,
        is_home_like: false,
        identifiers: { licence: id },
        facts: { trade: { kind: 'liquor', type: titleCase(row.TYPE) || undefined } },
        private_people: [],
      });
      if (!more) break;
      kept += 1;
    }
    ctx.rowsRead = kept;
  },
};

// ── 30. Montgomery County, MD Alcohol Licensees (Public Domain, ~1.1k) ───────────────────────────────────────────────
const mocoAlcohol = {
  key: 'moco_alcohol',
  files: () => [{ role: 'active', name: 'moco-alcohol.csv', url: config.SOURCES.moco_alcohol.files.active.url }],
  async stage(ctx) {
    const { normalize: n } = ctx;
    const seen = new Set();
    let kept = 0;
    for await (const row of ctx.csvRows(ctx.file('active'), {
      label: 'Montgomery County Alcohol Licensees',
      columns: ['licenseename', 'street', 'city', 'state', 'zip', 'licenseenumber', 'licensetype'],
      optional: ['accountname'],
    })) {
      const st = n.state(row.state) || 'MD';
      if (st !== 'MD') continue;
      const id = String(row.licenseenumber || '').replace(/\s/g, '');
      const name = n.clean(row.licenseename) || n.clean(row.accountname);
      if (!id || !name || seen.has(id)) continue;
      seen.add(id);
      const more = await ctx.put({
        source_id: id,
        kind: 'liquor_licence',
        name: titleCase(name) || name,
        address: row.street,
        city: titleCase(row.city),
        state: 'MD',
        zipcode: cleanZip(row.zip),
        status: 'ACTIVE',
        is_individual: false,
        is_home_like: false,
        identifiers: { licence: id },
        facts: { trade: { kind: 'liquor', type: n.clean(row.licensetype) || undefined } },
        private_people: [],
      });
      if (!more) break;
      kept += 1;
    }
    ctx.rowsRead = kept;
  },
};

// ── 31. City of Detroit Active Business Licenses (~1.4k commercial storefronts) ────────────────────────────────────────
const DETROIT_FIELDS = 'ObjectId,record_id,business_name,address,license_type,license_category,expiration_date,zip_code';

const detroitBiz = {
  key: 'detroit_biz',
  files: () => [{
    role: 'active',
    name: 'detroit-biz.ndjson',
    fetch: (dest) => arcgisQueryToFile({
      url: config.SOURCES.detroit_biz.files.active.url,
      where: '1=1',
      outFields: DETROIT_FIELDS,
      oidField: 'ObjectId',
      pageSize: 1000,
      maxPages: 15,
      dest,
      label: 'Detroit Business Licenses',
    }),
  }],
  async stage(ctx) {
    const { normalize: n } = ctx;
    const seen = new Set();
    let kept = 0;
    const rl = readline.createInterface({ input: fs.createReadStream(ctx.file('active'), { encoding: 'utf8' }), crlfDelay: Infinity });
    for await (const line of rl) {
      if (!line) continue;
      const row = JSON.parse(line);
      const id = String(row.record_id || row.ObjectId || '').replace(/\s/g, '');
      const name = n.clean(row.business_name);
      if (!id || !name || seen.has(id)) continue;
      const exp = n.isoDate(row.expiration_date);
      if (ctx.scope.activeOnly && exp && exp < ctx.today) continue;
      seen.add(id);
      const isInd = looksLikeIndividualSoleProp(name, null, null);
      const more = await ctx.put({
        source_id: id,
        kind: 'registration',
        name: isInd ? name : (titleCase(name) || name),
        address: isInd ? null : row.address,
        city: 'Detroit',
        state: 'MI',
        zipcode: cleanZip(row.zip_code),
        status: 'ACTIVE',
        valid_until: exp,
        is_individual: isInd,
        is_home_like: isInd || undefined,
        individual_credential: false,
        identifiers: { licence: id },
        facts: { registration: { entity_type: titleCase(row.license_category || row.license_type) || 'Business license' } },
        private_people: [],
      });
      if (!more) break;
      kept += 1;
    }
    ctx.rowsRead = kept;
  },
};

module.exports = {
  nola_biz: nolaBiz,
  co_liquor: coLiquor,
  tx_mixed_bev: txMixedBev,
  buffalo_biz: buffaloBiz,
  ct_auto: ctAuto,
  moco_food: mocoFood,
  austin_food: austinFood,
  cambridge_food: cambridgeFood,
  boston_food: bostonFood,
  pgh_food: pghFood,
  clark_food: clarkFood,
  or_olcc_liquor: orOlccLiquor,
  sd_biz: sdBiz,
  berkeley_biz: berkeleyBiz,
  nyc_dcwp: nycDcwp,
  nyc_food: nycFood,
  tacoma_biz: tacomaBiz,
  lasvegas_biz: lasvegasBiz,
  tucson_biz: tucsonBiz,
  philly_biz: phillyBiz,
  norfolk_biz: norfolkBiz,
  de_food: deFood,
  pgc_food: pgcFood,
  brla_food: brlaFood,
  fairfax_food: fairfaxFood,
  louisville_food: louisvilleFood,
  chicago_biz: chicagoBiz,
  chicago_food: chicagoFood,
  dc_alcohol: dcAlcohol,
  moco_alcohol: mocoAlcohol,
  detroit_biz: detroitBiz,
};
