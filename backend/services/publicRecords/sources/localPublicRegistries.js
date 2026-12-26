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

const fs = require('node:fs');
const config = require('../../../config/publicRecordSources');
const { looksLikePersonName } = require('../normalize');

function looksLikeIndividualSoleProp(legalName, dbaName) {
  const legal = String(legalName || '').trim();
  const dba = String(dbaName || '').trim();
  const distinctDba = dba && dba.toLowerCase() !== legal.toLowerCase();
  if (distinctDba && !looksLikePersonName(dba)) return false;
  const target = distinctDba ? dba : legal;
  return looksLikePersonName(target);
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
};
