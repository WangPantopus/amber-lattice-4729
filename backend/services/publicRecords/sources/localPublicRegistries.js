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
 *
 * Privacy firewall: owner/applicant/manager names are never stored in catalog rows; email columns are never read;
 * personal-name sole proprietors on municipal lists are flagged `is_individual: true, is_home_like: true`.
 */

const fs = require('node:fs');
const config = require('../../../config/publicRecordSources');

const CORP_WORDS = /\b(llc|l\.l\.c|inc|corp|corporation|co\.|company|ltd|limited|lp|llp|pllc|pc|p\.c|pa|p\.a|assoc|association|foundation|trust|partners|partnership|group|enterprises|services|service|solutions|consulting|studio|studios|shop|store|market|mart|cafe|coffee|bakery|grill|bar|pub|tavern|kitchen|pizza|sushi|taco|bbq|deli|bistro|restaurant|diner|catering|salon|spa|barber|beauty|nails|dental|clinic|medical|health|care|therapy|chiro|pharmacy|auto|motors|automotive|garage|repair|towing|construction|builders|contracting|roofing|plumbing|electric|electrical|hvac|heating|cooling|landscap|lawn|tree|cleaning|janitorial|painting|flooring|moving|storage|transport|trucking|logistics|realty|properties|property|insurance|accounting|tax|law|legal|design|media|tech|systems|labs|supply|supplies|wholesale|imports|exports|farms|ranch|nursery|hotel|motel|inn|lodge|apartments|church|school|academy|center|centre|club|gym|fitness|yoga|pet|vet|veterinary|printing|graphics|photo|photography|floral|flowers|jewelry|watches|optical|vision|hearing|travel|tours|events|music|records|books|games|toys|sports|golf|bikes|marine|boats|aviation|energy|solar|oil|gas|water|waste|security|pest|pool|glass|lock|key|signs|apparel|clothing|shoes|furniture|hardware|lumber|metal|steel|concrete|paving|drilling|welding|machine|tool|craft|art|gallery|vintage|thrift|antiques|liquor|wine|brewery|distillery|dispensary|smoke|vape|wireless|mobile|phone|computer|software|web|digital|marketing|agency|ventures|holdings|capital|financial|credit|bank|investments|management|productions|entertainment|studios|incorporated|brothers|sons|family|express|direct|plus|pro|pros|depot|house|world|zone|hub|lab|works|spot|corner|place|stop|way|line|point|view|park|plaza|square|village|heights|valley|creek|lake|river|bay|harbor|coast|pacific|northwest|cascade|puget|sound|emerald|rainier|olympic|metro|city|national|american|united|global|premier|elite|prime|quality|precision|custom|modern|classic|golden|silver|blue|green|red|star|sun|moon|eagle|lion|tiger|wolf|bear|oak|pine|cedar|maple)\b/i;

function looksLikeIndividualSoleProp(legalName, dbaName) {
  const legal = String(legalName || '').trim();
  const dba = String(dbaName || '').trim();
  const distinctDba = dba && dba.toLowerCase() !== legal.toLowerCase();
  if (distinctDba && !looksLikePersonName(dba)) return false;
  const target = distinctDba ? dba : legal;
  return looksLikePersonName(target);
}

function looksLikePersonName(name) {
  const s = String(name || '').trim();
  if (!s || /\d/.test(s) || /[&/@#]/.test(s) || CORP_WORDS.test(s)) return false;
  const tokens = s.replace(/,/g, ' ').split(/\s+/).filter(Boolean);
  if (tokens.length < 2 || tokens.length > 3) return false;
  return tokens.every((t) => /^[a-z][a-z'.-]{0,18}$/i.test(t));
}

const titleCase = (text) => {
  const s = String(text || '').replace(/\s+/g, ' ').trim();
  if (!s) return null;
  if (s === s.toUpperCase() || s === s.toLowerCase()) {
    return s.toLowerCase().replace(/\b([a-z])/g, (ch) => ch.toUpperCase())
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
        facts: { registration: { entity_type: btype || 'Business licence', ...(formed ? { formed } : {}) } },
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
    })) {
      const id = (row.licensenumber || '').replace(/\s/g, '');
      const name = n.clean(row.doingbusinessas) || n.clean(row.licenseename);
      const st = n.state(row.state) || 'CO';
      if (!id || !name || st !== 'CO') continue;
      const exp = n.isoDate(row.expiration);
      if (ctx.scope.activeOnly && exp && exp < today) continue;
      const more = await ctx.put({
        source_id: id,
        kind: 'liquor_licence',
        name: titleCase(name) || name,
        address: row.streetaddress,
        city: titleCase(row.city),
        state: 'CO',
        zipcode: cleanZip(row.zip),
        status: 'ACTIVE',
        valid_until: exp,
        is_individual: false,
        is_home_like: false,
        identifiers: { licence: id },
        facts: { trade: { kind: 'liquor', type: n.clean(row.licensetype) || undefined, ...(exp ? { expires: exp } : {}) } },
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
        facts: { registration: { entity_type: n.clean(row.description) || 'Business licence', ...(formed ? { formed } : {}) } },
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
      // Aggregate server-side to one row per registration_number (~13k rows vs 3.88M raw violation rows).
      const params = new URLSearchParams({
        $select: 'registration_number,max(business_name) as business_name,max(address) as address,'
          + 'max(city) as city,max(state) as state,max(zip) as zip,'
          + 'max(inspection_start_date) as inspection_start_date,max(status) as status',
        $group: 'registration_number',
        $limit: '50000',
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
    let kept = 0;
    for (const row of Array.isArray(rows) ? rows : []) {
      const id = String(row.registration_number || '').replace(/\s/g, '');
      const name = n.clean(row.business_name);
      const st = n.state(row.state) || 'MD';
      if (!id || !name || st !== 'MD') continue;
      const statusText = n.clean(row.status) || '';
      const closed = /out of business|closed/i.test(statusText);
      if (ctx.scope.activeOnly && closed) continue;
      const date = n.isoDate(row.inspection_start_date);
      const more = await ctx.put({
        source_id: id,
        kind: 'registration',
        name: titleCase(name) || name,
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
          ...(date ? { inspection: { last_date: date, result: statusText || undefined } } : {}),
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
        optional: ['descript', 'dayphncleaned', 'propertyid'],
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
};
