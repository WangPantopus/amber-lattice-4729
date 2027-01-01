'use strict';

/**
 * Wave 2B: Free, explicitly Public Domain / CC0 / ODC PDDL state and municipal public business registries & trade
 * licence portals (Socrata SODA3 export.csv, zero auth, zero fees).
 *
 * Privacy firewall:
 *   - Email columns are NEVER read.
 *   - Owner/officer/director/contact names go only to `private_people` (discarded before catalog Parquet/SQLite).
 *   - Individual professional/occupational licensees (`is_individual: true, individual_credential: true`) are findable
 *     only by exact licence number or phone — never by name search, never a street, never a map pin — and are counted
 *     separately from commercial businesses in the Census coverage meter.
 *   - Home-based businesses and sole proprietors without a commercial trade name are flagged `is_home_like: true` so
 *     their residential street never appears publicly.
 */

const fs = require('node:fs');
const readline = require('node:readline');
const config = require('../../../config/publicRecordSources');
const { lineRecords } = require('../csv');
const { arcgisQueryToFile } = require('../download');
const { entityKind } = require('./registries');
const { looksLikePersonName } = require('../normalize');

const ORG_SIGNAL = /\b(llc|l\.l\.c|inc|corp|corporation|company|co\.|ltd|llp|lp|lllp|pc|p\.c|pllc|pa|p\.a|association|associates|partners|partnership|group|holdings|enterprises|ventures|trust|foundation|church|ministries|ministry|school|academy|clinic|hospital|center|centre|medical|dental|health|pharmacy|bank|credit union|insurance|realty|properties|management|consulting|services|solutions|systems|technologies|tech|studio|studios|salon|spa|barber|grill|cafe|coffee|bakery|pizza|kitchen|restaurant|bar|pub|tavern|brewery|winery|market|mart|store|shop|auto|motors|garage|plumbing|electric|electrical|heating|cooling|hvac|roofing|construction|builders|contracting|contractors|landscaping|lawn|cleaning|cleaners|janitorial|moving|storage|transport|trucking|logistics|supply|supplies|manufacturing|industries|industrial|design|media|productions|photography|law|legal|cpa|accounting|tax|financial|capital|investments|fitness|gym|yoga|vet|veterinary|animal|pet|care|daycare|preschool|childcare|learning|hotel|motel|inn|resort|apartments|homes|housing)\b/i;

const isOrgName = (name) => ORG_SIGNAL.test(String(name || ''));

const nameTokens = (text) => String(text || '').toLowerCase().split(/[^\p{L}']+/u).filter(Boolean);

/** Is every word of the trade name one of the owner's own ("JOHN SMITH" for "SMITH JOHN A")? */
function isOwnName(dbaName, legalName) {
  const own = new Set(nameTokens(legalName));
  const words = nameTokens(dbaName);
  return words.length > 0 && !/\d/.test(String(dbaName)) && words.every((w) => own.has(w));
}

const CORP_OWNERSHIP = /\b(corp|corporation|inc|llc|l\.l\.c|llp|lp|partnership|company|non-?profit|nonprofit|trust|assoc|association|government|public|coop|co-op|joint venture|ltd|limited)\b/i;

/** A sole proprietor listed under their own name, with no trade name of their own to search by. */
function looksLikeIndividualSoleProp(legalName, dbaName, ownershipType) {
  const legal = String(legalName || '').trim();
  const dba = String(dbaName || '').trim();
  const ownType = String(ownershipType || '').trim();
  if (ownType && CORP_OWNERSHIP.test(ownType)) return false;
  if (legal && isOrgName(legal)) return false;
  const distinctDba = Boolean(dba) && dba.toLowerCase() !== legal.toLowerCase();
  const sole = /sole\s*prop|individual|person|natural/i.test(ownType);
  if (distinctDba && legal) return isOwnName(dba, legal) && (sole || looksLikePersonName(legal));
  const text = dba || legal;
  if (!text || isOrgName(text)) return false;
  // "LAST, FIRST" is a person's name whatever the words.
  return sole || /^[A-Z][A-Z'-]+,\s*[A-Z][A-Z'-]+(\s+[A-Z]\.?)?$/i.test(text) || looksLikePersonName(text);
}

/** The point of a Socrata georeference column: "POINT (-73.84593 40.78194)". */
function pointOf(value) {
  const [, lng, lat] = /POINT ?\((-?[\d.]+) (-?[\d.]+)\)/.exec(String(value || '')) || [];
  return { lat, lng };
}

const titleCase = (text) => {
  const s = String(text || '').replace(/\s+/g, ' ').trim();
  if (!s) return null;
  if (s === s.toUpperCase() || s === s.toLowerCase()) {
    return s.toLowerCase().replace(/(?<![a-z]['’])\b([a-z])/g, (ch) => ch.toUpperCase())
      .replace(/\b(Llc|Llp|Lp|Pc|Pllc|Cpa|Hvac|Dba|Usa|Us)\b/g, (w) => w.toUpperCase());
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

const socrataFiles = (key, role = 'active') => () => [
  { role, name: `${key}-${role}.csv`, url: config.SOURCES[key].files[role].url },
];

function regFacts({ type, formed, standing, jurisdiction, naics }) {
  const out = {};
  if (type) out.entity_type = type;
  if (formed) out.formed = formed;
  if (standing) out.standing = standing;
  if (jurisdiction) out.jurisdiction = jurisdiction;
  if (naics) out.naics = naics;
  return Object.keys(out).length ? { registration: out } : {};
}

// ── 1. Pennsylvania Dept. of State (4.22M rows -> 2.40M unique filings) ──────────────────────────────────────────────
const paDos = {
  key: 'pa_dos',
  files: socrataFiles('pa_dos', 'active'),
  async stage(ctx) {
    const { normalize: n } = ctx;
    const seen = new Set();
    let kept = 0;
    for await (const row of ctx.csvRows(ctx.file('active'), {
      label: 'Pennsylvania DOS file',
      columns: ['filingnumber', 'businessnameformatted', 'addressline1', 'addressline2', 'city', 'state', 'zip',
        'typeofbusinessregistration', 'creationdate'],
      optional: ['lastname', 'firstname', 'middlename', 'governorprincipalofficer'],
    })) {
      const id = row.filingnumber.replace(/\s/g, '');
      if (!id || seen.has(id)) continue;
      seen.add(id);
      const name = n.clean(row.businessnameformatted);
      if (!name) continue;
      const formed = n.isoDate(row.creationdate);
      const officer = [row.firstname, row.middlename, row.lastname].map(n.clean).filter(Boolean).join(' ');
      const more = await ctx.put({
        source_id: id,
        kind: 'registration',
        name,
        address: row.addressline1,
        address2: row.addressline2,
        city: row.city,
        state: row.state || 'PA',
        zipcode: row.zip,
        status: 'ACTIVE',
        valid_from: formed,
        identifiers: { state_entity_id: id },
        facts: regFacts({ type: entityKind(row.typeofbusinessregistration), formed, standing: 'ACTIVE', jurisdiction: 'PA' }),
        private_people: officer ? [{ name: officer, role: n.clean(row.governorprincipalofficer) || 'officer' }] : [],
      });
      if (!more) break;
      kept += 1;
    }
    ctx.rowsRead = kept;
  },
};

// ── 2. Pennsylvania Sales, Use & Hotel Occupancy Tax Licenses (~338k) ────────────────────────────────────────────────
const paSalesTax = {
  key: 'pa_sales_tax',
  files: socrataFiles('pa_sales_tax', 'active'),
  async stage(ctx) {
    const { normalize: n } = ctx;
    let kept = 0;
    for await (const row of ctx.csvRows(ctx.file('active'), {
      label: 'Pennsylvania Sales Tax file',
      columns: ['accountnumber', 'legalname', 'tradename', 'licensetype', 'expirationdate',
        'streetaddress', 'city', 'state', 'postalcode'],
    })) {
      const id = row.accountnumber.replace(/\s/g, '');
      const dba = n.clean(row.tradename);
      const legal = n.clean(row.legalname);
      const name = dba || legal;
      if (!id || !name) continue;
      const individual = looksLikeIndividualSoleProp(legal, dba, null);
      const more = await ctx.put({
        source_id: id,
        kind: 'registration',
        name,
        address: row.streetaddress,
        city: row.city,
        state: row.state || 'PA',
        zipcode: row.postalcode,
        status: 'ACTIVE',
        valid_until: n.isoDate(row.expirationdate),
        is_individual: individual,
        is_home_like: individual || undefined,
        individual_credential: false,
        identifiers: { licence: id },
        facts: regFacts({ type: titleCase(row.licensetype) || 'Sales tax permit', standing: 'ACTIVE', jurisdiction: 'PA' }),
        private_people: [],
      });
      if (!more) break;
      kept += 1;
    }
    ctx.rowsRead = kept;
  },
};

// ── 3. Pennsylvania DHS Child Care (~7.5k) ───────────────────────────────────────────────────────────────────────────
const paChildcare = {
  key: 'pa_childcare',
  files: socrataFiles('pa_childcare', 'providers'),
  async stage(ctx) {
    const { normalize: n } = ctx;
    let kept = 0;
    for await (const row of ctx.csvRows(ctx.file('providers'), {
      label: 'Pennsylvania Child Care file',
      columns: ['licensenumber', 'facilityname', 'providertype', 'facilityaddress', 'facilityaddresscontinued',
        'facilitycity', 'facilitystate', 'facilityzipcode', 'facilityphone', 'licenseissuedate', 'licenseexpirationdate',
        'childcapacity'],
      optional: ['masterproviderid', 'legalentityname', 'responsiblepersonfirstname', 'responsiblepersonlastname'],
    })) {
      const id = (row.licensenumber || row.masterproviderid || '').replace(/\s/g, '');
      const name = n.clean(row.facilityname) || n.clean(row.legalentityname);
      if (!id || !name) continue;
      const isHome = /family|home/i.test(row.providertype || '');
      const contact = [row.responsiblepersonfirstname, row.responsiblepersonlastname].map(n.clean).filter(Boolean).join(' ');
      const cap = Number(row.childcapacity);
      const more = await ctx.put({
        source_id: id,
        kind: 'childcare_licence',
        name,
        address: row.facilityaddress,
        address2: row.facilityaddresscontinued,
        city: row.facilitycity,
        state: row.facilitystate || 'PA',
        zipcode: row.facilityzipcode,
        phone: row.facilityphone,
        status: 'ACTIVE',
        valid_from: n.isoDate(row.licenseissuedate),
        valid_until: n.isoDate(row.licenseexpirationdate),
        is_individual: false,
        is_home_like: isHome || undefined,
        identifiers: { licence: id },
        facts: {
          trade: {
            kind: 'childcare',
            facility: titleCase(row.providertype) || 'Child care',
            ...(Number.isFinite(cap) && cap > 0 ? { capacity: cap } : {}),
          },
        },
        private_people: contact ? [{ name: contact, role: 'responsible_person' }] : [],
      });
      if (!more) break;
      kept += 1;
    }
    ctx.rowsRead = kept;
  },
};

// ── 4. Texas Comptroller Active Franchise Taxpayers (~3.04M active) ──────────────────────────────────────────────────
const TX_ORG_TYPES = {
  CL: 'LLC', FL: 'LLC', CT: 'Corporation', FT: 'Corporation', CN: 'Nonprofit corporation', FN: 'Nonprofit corporation',
  CP: 'Professional corporation', FP: 'Professional corporation', LP: 'Limited partnership', LF: 'Limited partnership',
  LL: 'LLP', RL: 'LLP', GP: 'General partnership',
};

const txFranchise = {
  key: 'tx_franchise',
  files: socrataFiles('tx_franchise', 'active'),
  async stage(ctx) {
    const { normalize: n } = ctx;
    let kept = 0;
    for await (const row of ctx.csvRows(ctx.file('active'), {
      label: 'Texas Franchise Taxpayers file',
      columns: ['taxpayernumber', 'taxpayername', 'taxpayeraddress', 'taxpayercity', 'taxpayerstate', 'taxpayerzip',
        'taxpayerorganizationaltype', 'secretaryofstatesosorcoafilenumber', 'soscharterdate',
        'righttotransactbusinesscode', 'naicscode'],
    })) {
      const right = String(row.righttotransactbusinesscode || '').trim().toUpperCase();
      if (ctx.scope.activeOnly && right !== 'A') continue;
      const taxpayer = row.taxpayernumber.replace(/\s/g, '');
      const sosFile = row.secretaryofstatesosorcoafilenumber.replace(/\s/g, '');
      const id = sosFile || taxpayer;
      const name = n.clean(row.taxpayername);
      if (!id || !name) continue;
      const formed = n.isoDate(row.soscharterdate);
      const identifiers = { state_entity_id: id };
      if (taxpayer && taxpayer !== id) identifiers.tx_taxpayer = taxpayer;
      const more = await ctx.put({
        source_id: id,
        kind: 'registration',
        name,
        address: row.taxpayeraddress,
        city: row.taxpayercity,
        state: row.taxpayerstate || 'TX',
        zipcode: row.taxpayerzip,
        status: right === 'A' ? 'ACTIVE' : right || null,
        valid_from: formed,
        identifiers,
        facts: regFacts({
          type: TX_ORG_TYPES[row.taxpayerorganizationaltype] || entityKind(row.taxpayerorganizationaltype),
          formed,
          standing: right === 'A' ? 'ACTIVE' : right,
          jurisdiction: 'TX',
          naics: n.clean(row.naicscode),
        }),
        private_people: [],
      });
      if (!more) break;
      kept += 1;
    }
    ctx.rowsRead = kept;
  },
};

// ── 5. Texas Comptroller Active Sales Tax Permit Holders (~898k incl. sole props) ────────────────────────────────────
const txSalesTax = {
  key: 'tx_sales_tax',
  files: socrataFiles('tx_sales_tax', 'active'),
  async stage(ctx) {
    const { normalize: n } = ctx;
    let kept = 0;
    for await (const row of ctx.csvRows(ctx.file('active'), {
      label: 'Texas Sales Tax Permits file',
      columns: ['taxpayernumber', 'taxpayername', 'outletnumber', 'outletname', 'outletaddress', 'outletcity',
        'outletstate', 'outletzipcode', 'outletnaicscode', 'outletpermitissuedate', 'taxpayerorganizationtype'],
    })) {
      const taxpayer = row.taxpayernumber.replace(/\s/g, '');
      const outlet = row.outletnumber.replace(/\s/g, '');
      const id = outlet ? `${taxpayer}-${outlet}` : taxpayer;
      const dba = n.clean(row.outletname);
      const legal = n.clean(row.taxpayername);
      const name = dba || legal;
      if (!id || !name) continue;
      // IS is the Comptroller's "individual - sole owner", so the taxpayer name is a person's and an outlet under it too.
      const isSole = /^(IS|SP|I)$/i.test(String(row.taxpayerorganizationtype || '').trim());
      const individual = isSole && (!dba || isOwnName(dba, legal));
      const issued = n.isoDate(row.outletpermitissuedate);
      const more = await ctx.put({
        source_id: id,
        kind: 'registration',
        name,
        permit: { types: [row.outletnaicscode] }, // as in federalLists.js
        address: row.outletaddress,
        city: row.outletcity,
        state: row.outletstate || 'TX',
        zipcode: row.outletzipcode,
        status: 'ACTIVE',
        valid_from: issued,
        is_individual: individual,
        is_home_like: individual || undefined,
        individual_credential: false,
        identifiers: { licence: id, ...(taxpayer ? { tx_taxpayer: taxpayer } : {}) },
        facts: regFacts({
          type: 'Sales tax permit',
          formed: issued,
          standing: 'ACTIVE',
          jurisdiction: 'TX',
          naics: n.clean(row.outletnaicscode),
        }),
        private_people: [],
      });
      if (!more) break;
      kept += 1;
    }
    ctx.rowsRead = kept;
  },
};

// ── 6. Texas HHSC Child Care (~14.9k active, with phone & website) ───────────────────────────────────────────────────
const txChildcare = {
  key: 'tx_childcare',
  files: socrataFiles('tx_childcare', 'providers'),
  async stage(ctx) {
    const { normalize: n } = ctx;
    let kept = 0;
    for await (const row of ctx.csvRows(ctx.file('providers'), {
      label: 'Texas Child Care file',
      columns: ['operationid', 'operationnumber', 'operationname', 'operationtype', 'operationstatus',
        'addressline', 'city', 'state', 'zipcode', 'phonenumber', 'websiteaddress', 'issuancedate', 'totalcapacity'],
      optional: ['administratordirectorname', 'temporarilyclosed'],
    })) {
      if (ctx.scope.activeOnly && (row.operationstatus !== 'Y' || row.temporarilyclosed === 'Y')) continue;
      const id = (row.operationnumber || row.operationid || '').replace(/\s/g, '');
      const name = n.clean(row.operationname);
      if (!id || !name) continue;
      const isHome = /home/i.test(row.operationtype || '');
      const cap = Number(row.totalcapacity);
      const director = n.clean(row.administratordirectorname);
      const more = await ctx.put({
        source_id: id,
        kind: 'childcare_licence',
        name,
        address: row.addressline,
        city: row.city,
        state: row.state || 'TX',
        zipcode: row.zipcode,
        phone: row.phonenumber,
        website_domain: domainOf(row.websiteaddress),
        status: 'ACTIVE',
        valid_from: n.isoDate(row.issuancedate),
        is_individual: false,
        is_home_like: isHome || undefined,
        identifiers: { licence: id },
        facts: {
          trade: {
            kind: 'childcare',
            facility: titleCase(row.operationtype) || 'Child care',
            ...(Number.isFinite(cap) && cap > 0 ? { capacity: cap } : {}),
          },
        },
        private_people: director ? [{ name: director, role: 'director' }] : [],
      });
      if (!more) break;
      kept += 1;
    }
    ctx.rowsRead = kept;
  },
};

// ── 7. City of Los Angeles Active Businesses (~634k incl. sole props, CC0) ───────────────────────────────────────────
const laBusinesses = {
  key: 'la_businesses',
  files: socrataFiles('la_businesses', 'active'),
  async stage(ctx) {
    const { normalize: n } = ctx;
    let kept = 0;
    for await (const row of ctx.csvRows(ctx.file('active'), {
      label: 'Los Angeles Active Businesses file',
      columns: ['locationaccount', 'businessname', 'dbaname', 'streetaddress', 'city', 'zipcode',
        'naics', 'primarynaicsdescription', 'locationstartdate', 'locationenddate'],
    })) {
      if (ctx.scope.activeOnly && n.clean(row.locationenddate)) continue;
      const id = row.locationaccount.replace(/\s/g, '');
      const dba = n.clean(row.dbaname);
      const legal = n.clean(row.businessname);
      const name = dba || legal;
      if (!id || !name) continue;
      const individual = looksLikeIndividualSoleProp(legal, dba, null);
      const started = n.isoDate(row.locationstartdate);
      const desc = titleCase(row.primarynaicsdescription);
      const more = await ctx.put({
        source_id: id,
        kind: 'registration',
        name,
        address: row.streetaddress,
        city: titleCase(row.city) || 'Los Angeles',
        state: 'CA',
        zipcode: row.zipcode,
        status: 'ACTIVE',
        valid_from: started,
        is_individual: individual,
        is_home_like: individual || undefined,
        individual_credential: false,
        identifiers: { licence: id },
        facts: regFacts({
          type: desc || 'Business registration',
          formed: started,
          standing: 'ACTIVE',
          jurisdiction: 'CA',
          naics: n.clean(row.naics),
        }),
        private_people: [],
      });
      if (!more) break;
      kept += 1;
    }
    ctx.rowsRead = kept;
  },
};

// ── 8. San Francisco Registered Business Locations (~129k active, ODC PDDL) ──────────────────────────────────────────
const sfBusinesses = {
  key: 'sf_businesses',
  files: socrataFiles('sf_businesses', 'active'),
  async stage(ctx) {
    const { normalize: n } = ctx;
    let kept = 0;
    for await (const row of ctx.csvRows(ctx.file('active'), {
      label: 'San Francisco Registered Businesses file',
      columns: ['uniqueid', 'businessaccountnumber', 'ownershipname', 'dbaname', 'streetaddress', 'city', 'state',
        'sourcezipcode', 'businessstartdate', 'businessenddate', 'locationstartdate', 'locationenddate',
        'administrativelyclosed', 'selfreportednaicscode', 'liccodedescription'],
    })) {
      if (ctx.scope.activeOnly && (n.clean(row.locationenddate) || n.clean(row.businessenddate) || n.clean(row.administrativelyclosed))) continue;
      const id = (row.uniqueid || row.businessaccountnumber || '').replace(/\s/g, '');
      const dba = n.clean(row.dbaname);
      const owner = n.clean(row.ownershipname);
      const name = dba || owner;
      if (!id || !name) continue;
      const individual = looksLikeIndividualSoleProp(owner, dba, null);
      const started = n.isoDate(row.locationstartdate || row.businessstartdate);
      const more = await ctx.put({
        source_id: id,
        kind: 'registration',
        name,
        address: row.streetaddress,
        city: titleCase(row.city) || 'San Francisco',
        state: row.state || 'CA',
        zipcode: row.sourcezipcode,
        status: 'ACTIVE',
        valid_from: started,
        is_individual: individual,
        is_home_like: individual || undefined,
        individual_credential: false,
        identifiers: {
          licence: id,
          ...(n.clean(row.businessaccountnumber) && row.businessaccountnumber !== id ? { state_entity_id: row.businessaccountnumber.replace(/\s/g, '') } : {}),
        },
        facts: regFacts({
          type: titleCase(row.liccodedescription) || 'Business registration',
          formed: started,
          standing: 'ACTIVE',
          jurisdiction: 'CA',
          naics: n.clean(row.selfreportednaicscode),
        }),
        private_people: owner && dba && !isOrgName(owner) ? [{ name: owner, role: 'owner' }] : [],
      });
      if (!more) break;
      kept += 1;
    }
    ctx.rowsRead = kept;
  },
};

// ── 9. City of Seattle Active Business License Tax Certificates (~86k, with UBI + phone) ─────────────────────────────
const seattleBiz = {
  key: 'seattle_biz',
  files: socrataFiles('seattle_biz', 'active'),
  async stage(ctx) {
    const { normalize: n } = ctx;
    let kept = 0;
    for await (const row of ctx.csvRows(ctx.file('active'), {
      label: 'Seattle Business Licenses file',
      columns: ['cityaccountnumber', 'businesslegalname', 'tradename', 'ownershiptype', 'naicscode',
        'naicsdescription', 'licensestartdate', 'streetaddress', 'city', 'state', 'zip', 'businessphone', 'ubi'],
    })) {
      const id = row.cityaccountnumber.replace(/\s/g, '');
      const dba = n.clean(row.tradename);
      const legal = n.clean(row.businesslegalname);
      const name = dba || legal;
      if (!id || !name) continue;
      const individual = looksLikeIndividualSoleProp(legal, dba, row.ownershiptype);
      const ubi = row.ubi.replace(/\D/g, '');
      const started = n.isoDate(row.licensestartdate);
      const more = await ctx.put({
        source_id: id,
        kind: 'registration',
        name,
        address: row.streetaddress,
        city: titleCase(row.city) || 'Seattle',
        state: row.state || 'WA',
        zipcode: row.zip,
        phone: row.businessphone,
        status: 'ACTIVE',
        valid_from: started,
        is_individual: individual,
        is_home_like: individual || undefined,
        individual_credential: false,
        identifiers: {
          licence: id,
          ...(ubi.length === 9 ? { ubi } : {}),
        },
        facts: regFacts({
          type: titleCase(row.naicsdescription) || entityKind(row.ownershiptype) || 'Business registration',
          formed: started,
          standing: 'ACTIVE',
          jurisdiction: 'WA',
          naics: n.clean(row.naicscode),
        }),
        private_people: [],
      });
      if (!more) break;
      kept += 1;
    }
    ctx.rowsRead = kept;
  },
};

// ── 10. Delaware Statewide Active Business Licenses (~75k) ───────────────────────────────────────────────────────────
const deBiz = {
  key: 'de_biz',
  files: socrataFiles('de_biz', 'active'),
  async stage(ctx) {
    const { normalize: n } = ctx;
    let kept = 0;
    for await (const row of ctx.csvRows(ctx.file('active'), {
      label: 'Delaware Business Licenses file',
      columns: ['licensenumber', 'businessname', 'tradename', 'businessactivity', 'currentlicensevalidfrom',
        'currentlicensevalidto', 'address1', 'address2', 'city', 'state', 'zip'],
    })) {
      const id = row.licensenumber.replace(/\s/g, '');
      const dba = n.clean(row.tradename);
      const legal = n.clean(row.businessname);
      const name = dba || legal;
      if (!id || !name) continue;
      const individual = looksLikeIndividualSoleProp(legal, dba, null);
      const from = n.isoDate(row.currentlicensevalidfrom);
      const more = await ctx.put({
        source_id: id,
        kind: 'registration',
        name,
        address: row.address1,
        address2: row.address2,
        city: titleCase(row.city),
        state: row.state || 'DE',
        zipcode: row.zip,
        status: 'ACTIVE',
        valid_from: from,
        valid_until: n.isoDate(row.currentlicensevalidto),
        is_individual: individual,
        is_home_like: individual || undefined,
        individual_credential: false,
        identifiers: { licence: id },
        facts: regFacts({
          type: titleCase(row.businessactivity) || 'Business license',
          formed: from,
          standing: 'ACTIVE',
          jurisdiction: 'DE',
        }),
        private_people: [],
      });
      if (!more) break;
      kept += 1;
    }
    ctx.rowsRead = kept;
  },
};

// ── 11. Delaware Professional & Occupational Licensing (~118k active) ────────────────────────────────────────────────
const deProf = {
  key: 'de_prof',
  files: socrataFiles('de_prof', 'active'),
  async stage(ctx) {
    const { normalize: n } = ctx;
    let kept = 0;
    for await (const row of ctx.csvRows(ctx.file('active'), {
      label: 'Delaware Professional Licensing file',
      columns: ['licenseno', 'combinedname', 'licensetype', 'city', 'state', 'zipcode',
        'issuedate', 'expirationdate', 'licensestatus'],
      optional: ['lastname', 'firstname'],
    })) {
      if (ctx.scope.activeOnly && !/^active$/i.test(String(row.licensestatus || '').trim())) continue;
      const id = row.licenseno.replace(/\s/g, '');
      const name = n.clean(row.combinedname) || [row.firstname, row.lastname].map(n.clean).filter(Boolean).join(' ');
      if (!id || !name) continue;
      const hasPerson = Boolean(n.clean(row.firstname) && n.clean(row.lastname));
      const individual = hasPerson || !isOrgName(name);
      const issued = n.isoDate(row.issuedate);
      const expires = n.isoDate(row.expirationdate);
      const more = await ctx.put({
        source_id: id,
        kind: 'contractor_licence',
        name,
        city: titleCase(row.city),
        state: row.state || 'DE',
        zipcode: row.zipcode,
        status: 'ACTIVE',
        valid_from: issued,
        valid_until: expires,
        is_individual: individual,
        is_home_like: true,
        individual_credential: individual,
        identifiers: { licence: id },
        facts: { licence: { type: titleCase(row.licensetype) || 'Professional license', since: issued, expires } },
        private_people: [],
      });
      if (!more) break;
      kept += 1;
    }
    ctx.rowsRead = kept;
  },
};

// ── 12. Delaware Child Care Licensing (~1.2k) ────────────────────────────────────────────────────────────────────────
const deChildcare = {
  key: 'de_childcare',
  files: socrataFiles('de_childcare', 'providers'),
  async stage(ctx) {
    const { normalize: n } = ctx;
    let kept = 0;
    for await (const row of ctx.csvRows(ctx.file('providers'), {
      label: 'Delaware Child Care file',
      columns: ['licensenumber', 'name', 'typeofchildcare', 'streetaddress', 'city', 'state', 'zipcode',
        'phonenumber', 'capacity'],
    })) {
      const id = row.licensenumber.replace(/\s/g, '');
      const name = n.clean(row.name);
      if (!id || !name) continue;
      const isHome = /family|home/i.test(row.typeofchildcare || '');
      const cap = Number(row.capacity);
      const more = await ctx.put({
        source_id: id,
        kind: 'childcare_licence',
        name,
        address: row.streetaddress,
        city: titleCase(row.city),
        state: row.state || 'DE',
        zipcode: row.zipcode,
        phone: row.phonenumber,
        status: 'ACTIVE',
        is_individual: false,
        is_home_like: isHome || undefined,
        identifiers: { licence: id },
        facts: {
          trade: {
            kind: 'childcare',
            facility: titleCase(row.typeofchildcare) || 'Child care',
            ...(Number.isFinite(cap) && cap > 0 ? { capacity: cap } : {}),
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

// ── 13. Colorado Trade Names / DBAs (~264k active) ───────────────────────────────────────────────────────────────────
const coTradenames = {
  key: 'co_tradenames',
  files: socrataFiles('co_tradenames', 'active'),
  async stage(ctx) {
    const { normalize: n } = ctx;
    let kept = 0;
    for await (const row of ctx.csvRows(ctx.file('active'), {
      label: 'Colorado Trade Names file',
      columns: ['mastertradenameid', 'tradenamedescription', 'tradenameform', 'effectivedate',
        'registrantorganization', 'address1', 'address2', 'city', 'state', 'zipcode', 'entitystatus', 'entityid'],
      optional: ['firstname', 'middlename', 'lastname'],
    })) {
      const st = String(row.entitystatus || '').trim().toUpperCase();
      if (ctx.scope.activeOnly && st && st !== 'GOOD') continue;
      const id = row.mastertradenameid.replace(/\s/g, '');
      const name = n.clean(row.tradenamedescription);
      if (!id || !name) continue;
      const formed = n.isoDate(row.effectivedate);
      const entityId = row.entityid.replace(/\s/g, '');
      const person = [row.firstname, row.middlename, row.lastname].map(n.clean).filter(Boolean).join(' ');
      const isSole = /INDIV/i.test(row.tradenameform || '');
      const more = await ctx.put({
        source_id: id,
        kind: 'registration',
        name,
        address: row.address1,
        address2: row.address2,
        city: titleCase(row.city),
        state: row.state || 'CO',
        zipcode: row.zipcode,
        status: 'ACTIVE',
        valid_from: formed,
        is_individual: false,
        is_home_like: isSole || undefined,
        identifiers: { licence: id, ...(entityId ? { state_entity_id: entityId } : {}) },
        facts: regFacts({ type: 'Trade name', formed, standing: 'ACTIVE', jurisdiction: 'CO' }),
        private_people: person ? [{ name: person, role: 'registrant' }] : [],
      });
      if (!more) break;
      kept += 1;
    }
    ctx.rowsRead = kept;
  },
};

// ── 14. Colorado DORA Professional & Occupational Licenses (~611k active) ────────────────────────────────────────────
const coDora = {
  key: 'co_dora',
  files: socrataFiles('co_dora', 'active'),
  async stage(ctx) {
    const { normalize: n } = ctx;
    let kept = 0;
    for await (const row of ctx.csvRows(ctx.file('active'), {
      label: 'Colorado DORA Licenses file',
      columns: ['licensenumber', 'entityname', 'lastname', 'firstname', 'city', 'state', 'mailzipcode',
        'licenseprefix', 'subcategory', 'licensestatusdescription', 'licensefirstissuedate', 'licenseexpirationdate'],
      optional: ['middlename', 'suffix', 'specialty', 'title'],
    })) {
      if (ctx.scope.activeOnly && !/^active$/i.test(String(row.licensestatusdescription || '').trim())) continue;
      const id = row.licensenumber.replace(/\s/g, '');
      const entity = n.clean(row.entityname);
      const person = [row.firstname, row.middlename, row.lastname, row.suffix].map(n.clean).filter(Boolean).join(' ');
      const name = entity || person;
      if (!id || !name) continue;
      const individual = !entity;
      const issued = n.isoDate(row.licensefirstissuedate);
      const expires = n.isoDate(row.licenseexpirationdate);
      const type = titleCase(row.subcategory || row.specialty || row.title || row.licenseprefix) || 'Professional license';
      const more = await ctx.put({
        source_id: id,
        kind: 'contractor_licence',
        name,
        city: titleCase(row.city),
        state: row.state || 'CO',
        zipcode: row.mailzipcode,
        status: 'ACTIVE',
        valid_from: issued,
        valid_until: expires,
        is_individual: individual,
        is_home_like: true,
        individual_credential: individual,
        identifiers: { licence: id },
        facts: { licence: { type, since: issued, expires } },
        private_people: [],
      });
      if (!more) break;
      kept += 1;
    }
    ctx.rowsRead = kept;
  },
};

// ── 15. Colorado Licensed Child Care Facilities (~4.5k, ODC PDDL) ────────────────────────────────────────────────────
const coChildcare = {
  key: 'co_childcare',
  files: socrataFiles('co_childcare', 'providers'),
  async stage(ctx) {
    const { normalize: n } = ctx;
    let kept = 0;
    for await (const row of ctx.csvRows(ctx.file('providers'), {
      label: 'Colorado Child Care file',
      columns: ['licensenumber', 'providername', 'providerservicetype', 'streetaddress', 'city', 'state', 'zip',
        'totallicensedcapacity'],
      optional: ['qualityratingexpirationdate'],
    })) {
      const id = row.licensenumber.replace(/\s/g, '');
      const name = n.clean(row.providername);
      if (!id || !name) continue;
      const isHome = /home/i.test(row.providerservicetype || '');
      const cap = Number(row.totallicensedcapacity);
      const more = await ctx.put({
        source_id: id,
        kind: 'childcare_licence',
        name,
        address: row.streetaddress,
        city: titleCase(row.city),
        state: row.state || 'CO',
        zipcode: row.zip,
        status: 'ACTIVE',
        valid_until: n.isoDate(row.qualityratingexpirationdate),
        is_individual: false,
        is_home_like: isHome || undefined,
        identifiers: { licence: id },
        facts: {
          trade: {
            kind: 'childcare',
            facility: titleCase(row.providerservicetype) || 'Child care',
            ...(Number.isFinite(cap) && cap > 0 ? { capacity: cap } : {}),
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

// ── 16. City of Denver Active Business Licenses (~56.6k) ─────────────────────────────────────────────────────────────
const denverBiz = {
  key: 'denver_biz',
  files: socrataFiles('denver_biz', 'active'),
  async stage(ctx) {
    const { normalize: n } = ctx;
    let kept = 0;
    for await (const row of ctx.csvRows(ctx.file('active'), {
      label: 'Denver Business Licenses file',
      columns: ['bfn', 'entityname', 'tradename', 'licensetype', 'licensesubtype', 'licensestatus',
        'address', 'zip', 'applicationdate', 'expirationdate'],
    })) {
      if (ctx.scope.activeOnly && !/active/i.test(String(row.licensestatus || ''))) continue;
      const id = row.bfn.replace(/\s/g, '');
      const dba = n.clean(row.tradename);
      const legal = n.clean(row.entityname);
      const name = dba || legal;
      if (!id || !name) continue;
      const individual = looksLikeIndividualSoleProp(legal, dba, null);
      const started = n.isoDate(row.applicationdate);
      const more = await ctx.put({
        source_id: id,
        kind: 'registration',
        name,
        address: row.address,
        city: 'Denver',
        state: 'CO',
        zipcode: row.zip,
        status: 'ACTIVE',
        valid_from: started,
        valid_until: n.isoDate(row.expirationdate),
        is_individual: individual,
        is_home_like: individual || undefined,
        individual_credential: false,
        identifiers: { licence: id },
        facts: regFacts({
          type: titleCase(row.licensesubtype || row.licensetype) || 'Business license',
          formed: started,
          standing: 'ACTIVE',
          jurisdiction: 'CO',
        }),
        private_people: [],
      });
      if (!more) break;
      kept += 1;
    }
    ctx.rowsRead = kept;
  },
};

// ── 17. Connecticut DCP State Licenses & Credentials (~200k businesses + ~569k individuals) ──────────────────────────
const ctDcp = {
  key: 'ct_dcp',
  files: socrataFiles('ct_dcp', 'active'),
  async stage(ctx) {
    const { normalize: n } = ctx;
    let kept = 0;
    for await (const row of ctx.csvRows(ctx.file('active'), {
      label: 'Connecticut DCP Licenses file',
      columns: ['credentialid', 'credentialnumber', 'name', 'type', 'businessname', 'dba',
        'credentialtype', 'credential', 'status', 'active', 'issuedate', 'expirationdate',
        'address', 'city', 'state', 'zip'],
    })) {
      if (ctx.scope.activeOnly && String(row.active || '').trim() !== '1') continue;
      const type = String(row.type || '').trim().toUpperCase();
      // Skip liquor product brand registrations (not businesses).
      if (type === 'LBD BRAND') continue;
      const id = (row.credentialnumber || row.credentialid || '').replace(/\s/g, '');
      const dba = n.clean(row.dba);
      const biz = n.clean(row.businessname);
      const personOrName = n.clean(row.name);
      const isInd = type === 'INDIVIDUAL' || type === 'EMPLOYEE ONLY';
      const name = isInd ? (personOrName || dba || biz) : (dba || biz || personOrName);
      if (!id || !name) continue;
      const issued = n.isoDate(row.issuedate);
      const expires = n.isoDate(row.expirationdate);
      const more = await ctx.put({
        source_id: id,
        kind: 'contractor_licence',
        name,
        address: isInd ? null : row.address,
        city: titleCase(row.city),
        state: row.state || 'CT',
        zipcode: row.zip,
        status: 'ACTIVE',
        valid_from: issued,
        valid_until: expires,
        is_individual: isInd,
        is_home_like: isInd || undefined,
        individual_credential: isInd,
        identifiers: { licence: id },
        facts: { licence: { type: titleCase(row.credential || row.credentialtype) || 'State license', since: issued, expires } },
        private_people: [],
      });
      if (!more) break;
      kept += 1;
    }
    ctx.rowsRead = kept;
  },
};

// ── 18. Oregon Building Codes Division Active Licenses (~47k) ────────────────────────────────────────────────────────
const orBcd = {
  key: 'or_bcd',
  files: socrataFiles('or_bcd', 'active'),
  async stage(ctx) {
    const { normalize: n } = ctx;
    let kept = 0;
    for await (const row of ctx.csvRows(ctx.file('active'), {
      label: 'Oregon BCD Licenses file',
      columns: ['licnbr', 'profession', 'lictype', 'fullname', 'dba', 'addr1', 'addr2',
        'city', 'state', 'zipcode', 'licstatus', 'expirationdate'],
    })) {
      if (ctx.scope.activeOnly && !/^active$/i.test(String(row.licstatus || '').trim())) continue;
      const id = row.licnbr.replace(/\s/g, '');
      const dba = n.clean(row.dba);
      const full = n.clean(row.fullname);
      const name = dba || full;
      if (!id || !name) continue;
      const individual = !dba && !isOrgName(full);
      const expires = n.isoDate(row.expirationdate);
      const more = await ctx.put({
        source_id: id,
        kind: 'contractor_licence',
        name,
        address: individual ? null : row.addr1,
        address2: individual ? null : row.addr2,
        city: titleCase(row.city),
        state: row.state || 'OR',
        zipcode: row.zipcode,
        status: 'ACTIVE',
        valid_until: expires,
        is_individual: individual,
        is_home_like: individual || undefined,
        individual_credential: individual,
        identifiers: { licence: id },
        facts: { licence: { type: titleCase(row.lictype || row.profession) || 'Trade license', expires } },
        private_people: [],
      });
      if (!more) break;
      kept += 1;
    }
    ctx.rowsRead = kept;
  },
};

// ── 19. Washington State Certified Public Accountants (~26.5k active individuals) ────────────────────────────────────
const waCpa = {
  key: 'wa_cpa',
  files: socrataFiles('wa_cpa', 'active'),
  async stage(ctx) {
    const { normalize: n } = ctx;
    let kept = 0;
    for await (const row of ctx.csvRows(ctx.file('active'), {
      label: 'Washington CPA file',
      columns: ['credentialnumber', 'firstname', 'middlename', 'lastname', 'suffix', 'preferredname',
        'city', 'state', 'status', 'originalissuedate', 'expirationdate'],
    })) {
      if (ctx.scope.activeOnly && !/licensed to practice/i.test(String(row.status || ''))) continue;
      const id = row.credentialnumber.replace(/\s/g, '');
      const name = n.clean(row.preferredname)
        || [row.firstname, row.middlename, row.lastname, row.suffix].map(n.clean).filter(Boolean).join(' ');
      if (!id || !name) continue;
      const issued = n.isoDate(row.originalissuedate);
      const expires = n.isoDate(row.expirationdate);
      const more = await ctx.put({
        source_id: id,
        kind: 'contractor_licence',
        name,
        city: titleCase(row.city),
        state: row.state || 'WA',
        status: 'ACTIVE',
        valid_from: issued,
        valid_until: expires,
        is_individual: true,
        is_home_like: true,
        individual_credential: true,
        identifiers: { licence: id },
        facts: { licence: { type: 'CPA', since: issued, expires } },
        private_people: [],
      });
      if (!more) break;
      kept += 1;
    }
    ctx.rowsRead = kept;
  },
};

// ── 20. City of Kansas City, MO Business License Holders (~28k) ──────────────────────────────────────────────────────
const kcmoBiz = {
  key: 'kcmo_biz',
  files: socrataFiles('kcmo_biz', 'active'),
  async stage(ctx) {
    const { normalize: n } = ctx;
    let kept = 0;
    for await (const row of ctx.csvRows(ctx.file('active'), {
      label: 'Kansas City MO Business Licenses file',
      columns: ['id', 'businessname', 'dbaname', 'businesstype', 'address', 'city', 'state', 'zipcode'],
    })) {
      const id = row.id.replace(/\s/g, '');
      const dba = n.clean(row.dbaname);
      const legal = n.clean(row.businessname);
      const name = dba || legal;
      if (!id || !name) continue;
      const individual = looksLikeIndividualSoleProp(legal, dba, null);
      const more = await ctx.put({
        source_id: id,
        kind: 'registration',
        name,
        address: row.address,
        city: titleCase(row.city) || 'Kansas City',
        state: row.state || 'MO',
        zipcode: row.zipcode,
        status: 'ACTIVE',
        is_individual: individual,
        is_home_like: individual || undefined,
        individual_credential: false,
        identifiers: { licence: id },
        facts: regFacts({ type: titleCase(row.businesstype) || 'Business license', standing: 'ACTIVE', jurisdiction: 'MO' }),
        private_people: [],
      });
      if (!more) break;
      kept += 1;
    }
    ctx.rowsRead = kept;
  },
};

// ── 21. East Baton Rouge Parish (LA) Open Registered Businesses (~37.5k) ─────────────────────────────────────────────
const brlaBiz = {
  key: 'brla_biz',
  files: socrataFiles('brla_biz', 'active'),
  async stage(ctx) {
    const { normalize: n } = ctx;
    let kept = 0;
    for await (const row of ctx.csvRows(ctx.file('active'), {
      label: 'East Baton Rouge Businesses file',
      columns: ['accountno', 'accountname', 'legalname', 'businessstatus', 'ownershiptype', 'homebasedbusiness',
        'naicscode', 'naicscategory', 'businessopendate', 'physicaladdressline1', 'physicaladdressline2',
        'physicaladdresscity', 'physicaladdressstate', 'physicaladdresszipcode'],
      optional: ['contactperson'],
    })) {
      if (ctx.scope.activeOnly && String(row.businessstatus || '').trim().toUpperCase() !== 'O') continue;
      const id = row.accountno.replace(/\s/g, '');
      const dba = n.clean(row.accountname);
      const legal = n.clean(row.legalname);
      const name = dba || legal;
      if (!id || !name) continue;
      const homeFlag = /^(Y|YES|TRUE|1)$/i.test(String(row.homebasedbusiness || '').trim());
      const individual = looksLikeIndividualSoleProp(legal, dba, row.ownershiptype);
      const started = n.isoDate(row.businessopendate);
      const contact = n.clean(row.contactperson);
      const more = await ctx.put({
        source_id: id,
        kind: 'registration',
        name,
        address: row.physicaladdressline1,
        address2: row.physicaladdressline2,
        city: titleCase(row.physicaladdresscity) || 'Baton Rouge',
        state: row.physicaladdressstate || 'LA',
        zipcode: row.physicaladdresszipcode,
        status: 'ACTIVE',
        valid_from: started,
        is_individual: individual,
        is_home_like: homeFlag || individual || undefined,
        individual_credential: false,
        identifiers: { licence: id },
        facts: regFacts({
          type: titleCase(row.naicscategory) || 'Business registration',
          formed: started,
          standing: 'ACTIVE',
          jurisdiction: 'LA',
          naics: n.clean(row.naicscode),
        }),
        private_people: contact ? [{ name: contact, role: 'contact' }] : [],
      });
      if (!more) break;
      kept += 1;
    }
    ctx.rowsRead = kept;
  },
};

// ── 22. District of Columbia Commercial Basic Business Licenses (~43.6k active, CC0) ─────────────────────────────────
const DC_WHERE = "LICENSESTATUS='Active' AND BUSINESSACTIVITY NOT IN ('One Family Rental','Two Family Rental') AND (ENTITYNAME IS NOT NULL OR ENTITYTRADENAME IS NOT NULL)";
const DC_FIELDS = 'OBJECTID,CUSTOMERNUMBER,ENTITYNAME,ENTITYTRADENAME,ENTITYTYPE,BUSINESSACTIVITY,PREMISEADDRESS,LICENSESTARTDATE,LICENSEENDDATE,INITIALISSUEDATE';

function parseDcAddress(raw) {
  const s = String(raw || '').trim();
  if (!s) return { street: null, city: 'Washington', state: 'DC', zipcode: null };
  const zipMatch = s.match(/\b(\d{5})(?:-\d{4})?\b/);
  const parts = s.split(',').map((p) => p.trim()).filter(Boolean);
  const street = parts[0] || null;
  return { street, city: 'Washington', state: 'DC', zipcode: zipMatch ? zipMatch[1] : null };
}

const dcBbl = {
  key: 'dc_bbl',
  files: () => [{
    role: 'active',
    name: 'dc-bbl-active.ndjson',
    async fetch(dest) {
      const fs = require('node:fs');
      const base = config.SOURCES.dc_bbl.files.active.url;
      const out = fs.createWriteStream(dest, { highWaterMark: 1 << 20 });
      let lastOid = -1;
      for (let page = 0; page < 100; page += 1) {
        const where = `${DC_WHERE} AND OBJECTID > ${lastOid}`;
        const params = new URLSearchParams({
          where,
          outFields: DC_FIELDS,
          orderByFields: 'OBJECTID ASC',
          resultRecordCount: '2000',
          f: 'json',
        });
        const res = await fetch(`${base}?${params.toString()}`, {
          headers: { 'User-Agent': 'PantopusCatalog/1.0' },
          signal: AbortSignal.timeout(30000),
        });
        if (!res.ok) throw new Error(`DC BBL answered HTTP ${res.status}`);
        const json = await res.json();
        const features = Array.isArray(json.features) ? json.features : [];
        if (!features.length) break;
        for (const f of features) {
          const a = f.attributes || {};
          if (typeof a.OBJECTID === 'number' && a.OBJECTID > lastOid) lastOid = a.OBJECTID;
          if (!out.write(`${JSON.stringify(a)}\n`)) {
            await new Promise((resolve) => out.once('drain', resolve));
          }
        }
        if (features.length < 2000 && !json.exceededTransferLimit) break;
      }
      await new Promise((resolve, reject) => out.end((err) => (err ? reject(err) : resolve())));
    },
  }],
  async stage(ctx) {
    const fs = require('node:fs');
    const readline = require('node:readline');
    const { normalize: n } = ctx;
    const msToIso = (ms) => (typeof ms === 'number' && Number.isFinite(ms) ? new Date(ms).toISOString().slice(0, 10) : null);
    let kept = 0;
    const rl = readline.createInterface({ input: fs.createReadStream(ctx.file('active'), { encoding: 'utf8' }), crlfDelay: Infinity });
    for await (const line of rl) {
      if (!line) continue;
      const row = JSON.parse(line);
      const id = String(row.CUSTOMERNUMBER || row.OBJECTID || '').replace(/\s/g, '');
      const dba = n.clean(row.ENTITYTRADENAME);
      const legal = n.clean(row.ENTITYNAME);
      const name = dba || legal;
      if (!id || !name) continue;
      const individual = looksLikeIndividualSoleProp(legal, dba, row.ENTITYTYPE);
      const addr = parseDcAddress(row.PREMISEADDRESS);
      const started = msToIso(row.INITIALISSUEDATE) || msToIso(row.LICENSESTARTDATE);
      const more = await ctx.put({
        source_id: id,
        kind: 'registration',
        name,
        address: addr.street,
        city: addr.city,
        state: addr.state,
        zipcode: addr.zipcode,
        status: 'ACTIVE',
        valid_from: started,
        valid_until: msToIso(row.LICENSEENDDATE),
        is_individual: individual,
        is_home_like: individual || undefined,
        individual_credential: false,
        identifiers: { licence: id },
        facts: regFacts({
          type: titleCase(row.BUSINESSACTIVITY) || entityKind(row.ENTITYTYPE) || 'Business license',
          formed: started,
          standing: 'ACTIVE',
          jurisdiction: 'DC',
        }),
        private_people: [],
      });
      if (!more) break;
      kept += 1;
    }
    ctx.rowsRead = kept;
  },
};

// ── 23. District of Columbia Corporate Registration (~65k active DC-located entities, CC0) ───────────────────────────
const DC_CORP_WHERE = "ENTITY_STATUS LIKE 'Active%' AND (BUSINESS_STATE='DC' OR BUSINESS_STATE IS NULL)";
const DC_CORP_FIELDS = 'OBJECTID,FILE_NUMBER,MODELTYPE,BUSINESS_NAME,BUSNIESS_ADDRESS_LINE1,BUSNIESS_ADDRESS_LINE2,BUSINESS_CITY,BUSINESS_STATE,ZIPCODE,EFFECTIVE_DATE';

const dcCorp = {
  key: 'dc_corp',
  files: () => [{
    role: 'active',
    name: 'dc-corp-active.ndjson',
    fetch: (dest) => arcgisQueryToFile({
      url: config.SOURCES.dc_corp.files.active.url,
      where: DC_CORP_WHERE,
      outFields: DC_CORP_FIELDS,
      oidField: 'OBJECTID',
      pageSize: 2000,
      maxPages: 120,
      dest,
      label: 'DC Corporate Registration',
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
      const id = String(row.FILE_NUMBER || '').replace(/\s/g, '');
      const name = n.clean(row.BUSINESS_NAME);
      if (!id || !name || seen.has(id)) continue;
      const st = n.state(row.BUSINESS_STATE) || 'DC';
      if (st !== 'DC') continue;
      seen.add(id);
      const formed = msToIso(row.EFFECTIVE_DATE);
      const more = await ctx.put({
        source_id: id,
        kind: 'registration',
        name,
        address: row.BUSNIESS_ADDRESS_LINE1,
        address2: row.BUSNIESS_ADDRESS_LINE2,
        city: titleCase(row.BUSINESS_CITY) || 'Washington',
        state: 'DC',
        zipcode: row.ZIPCODE,
        status: 'ACTIVE',
        valid_from: formed,
        is_individual: false,
        identifiers: { state_entity_id: id },
        facts: regFacts({
          type: entityKind(row.MODELTYPE) || 'Business registration',
          formed,
          standing: 'ACTIVE',
          jurisdiction: 'DC',
        }),
        private_people: [],
      });
      if (!more) break;
      kept += 1;
    }
    ctx.rowsRead = kept;
  },
};

// ── 24. Texas TDLR Active Trade & Occupational Licenses (~1.01M: ~105k shops/contractors + ~905k individuals) ────────
function parseCityStateZip(raw, fallbackState) {
  const s = String(raw || '').replace(/\s+/g, ' ').trim();
  if (!s) return { city: null, state: fallbackState, zipcode: null };
  const m = /^(.+?)[,\s]+([A-Z]{2})\s+(\d{5})(?:-\d{4})?$/i.exec(s);
  if (m) return { city: titleCase(m[1].replace(/,\s*$/, '')), state: m[2].toUpperCase(), zipcode: m[3] };
  const m2 = /^(.+?)[,\s]+([A-Z]{2})$/i.exec(s);
  if (m2) return { city: titleCase(m2[1].replace(/,\s*$/, '')), state: m2[2].toUpperCase(), zipcode: null };
  return { city: titleCase(s), state: fallbackState, zipcode: null };
}

const txTdlr = {
  key: 'tx_tdlr',
  files: socrataFiles('tx_tdlr', 'active'),
  async stage(ctx) {
    const { normalize: n } = ctx;
    const seen = new Set();
    let kept = 0;
    for await (const row of ctx.csvRows(ctx.file('active'), {
      label: 'Texas TDLR Licenses file',
      columns: ['licensetype', 'licensenumber', 'businessname', 'businessaddressline1', 'businessaddressline2',
        'businesscitystatezip', 'businesstelephone', 'licenseexpirationdatemmddccyy'],
      optional: ['ownername', 'mailingaddresscitystatezip'],
    })) {
      const licNum = String(row.licensenumber || '').replace(/\s/g, '');
      const licType = n.clean(row.licensetype);
      const bizName = n.clean(row.businessname);
      const owner = n.clean(row.ownername);
      const name = bizName || owner;
      if (!licNum || !name) continue;
      const exp = n.isoDate(row.licenseexpirationdatemmddccyy);
      if (ctx.scope.activeOnly && exp && exp < ctx.today) continue;
      const typeSlug = String(licType || 'TDLR').replace(/[^A-Za-z0-9]+/g, '').slice(0, 8).toUpperCase();
      const sourceId = seen.has(licNum) ? `${typeSlug}-${licNum}` : licNum;
      if (seen.has(sourceId)) continue;
      seen.add(sourceId);
      const bizAddr = n.clean(row.businessaddressline1);
      const loc = parseCityStateZip(row.businesscitystatezip || row.mailingaddresscitystatezip, 'TX');
      if (loc.state !== 'TX') continue;
      // Individual technicians/apprentices/cosmetologists without a commercial shop stay findable by license # only.
      const individual = !bizAddr || looksLikeIndividualSoleProp(owner || bizName, bizName, null);
      const more = await ctx.put({
        source_id: sourceId,
        kind: 'contractor_licence',
        name: individual ? name : (titleCase(name) || name),
        address: individual ? null : bizAddr,
        address2: individual ? null : row.businessaddressline2,
        city: loc.city,
        state: 'TX',
        zipcode: loc.zipcode,
        phone: row.businesstelephone,
        status: 'ACTIVE',
        valid_until: exp,
        is_individual: individual,
        is_home_like: individual || undefined,
        individual_credential: individual,
        identifiers: { licence: licNum },
        facts: { licence: { type: titleCase(licType) || 'Trade license', ...(exp ? { expires: exp } : {}) } },
        private_people: !individual && owner ? [{ name: owner, role: 'owner' }] : [],
      });
      if (!more) break;
      kept += 1;
    }
    ctx.rowsRead = kept;
  },
};

// ── 25. Texas Dept. of Insurance Active Agencies (~23k TX organizations) ─────────────────────────────────────────────
const txInsurance = {
  key: 'tx_insurance',
  files: socrataFiles('tx_insurance', 'active'),
  async stage(ctx) {
    const { normalize: n } = ctx;
    const seen = new Set();
    let kept = 0;
    for await (const row of ctx.csvRows(ctx.file('active'), {
      label: 'Texas Insurance Agencies file',
      columns: ['licensenumber', 'name', 'orgtype', 'licensetype', 'issuedate',
        'expirationdate', 'city', 'state', 'postalcode'],
      optional: ['npn'],
    })) {
      const st = n.state(row.state);
      if (st !== 'TX') continue;
      const id = String(row.licensenumber || '').replace(/\s/g, '');
      const name = n.clean(row.name);
      if (!id || !name || seen.has(id)) continue;
      const exp = n.isoDate(row.expirationdate);
      if (ctx.scope.activeOnly && exp && exp < ctx.today) continue;
      seen.add(id);
      const formed = n.isoDate(row.issuedate);
      const more = await ctx.put({
        source_id: id,
        kind: 'registration',
        name: titleCase(name) || name,
        city: titleCase(row.city),
        state: 'TX',
        zipcode: row.postalcode,
        status: 'ACTIVE',
        valid_from: formed,
        valid_until: exp,
        is_individual: false,
        identifiers: { licence: id },
        facts: regFacts({
          type: titleCase(row.licensetype) || 'Insurance agency',
          formed,
          standing: 'ACTIVE',
          jurisdiction: 'TX',
        }),
        private_people: [],
      });
      if (!more) break;
      kept += 1;
    }
    ctx.rowsRead = kept;
  },
};

// ── 26. Florida DBPR Active Contractors, Cosmetology Salons & Real Estate Corps (headerless CSV extracts) ────────────
const FL_MONTHS = { JAN: '01', FEB: '02', MAR: '03', APR: '04', MAY: '05', JUN: '06', JUL: '07', AUG: '08', SEP: '09', OCT: '10', NOV: '11', DEC: '12' };
function flDate(raw, n) {
  const s = String(raw || '').trim();
  if (!s) return null;
  const iso = n.isoDate(s);
  if (iso) return iso;
  const m = /^(\d{1,2})-([A-Za-z]{3})-(\d{2})$/.exec(s);
  if (!m) return null;
  const mon = FL_MONTHS[m[2].toUpperCase()];
  if (!mon) return null;
  const yy = Number(m[3]);
  const yyyy = yy <= 40 ? 2000 + yy : 1900 + yy;
  return `${yyyy}-${mon}-${m[1].padStart(2, '0')}`;
}

const FL_CONSTR_CODES = {
  CGC: 'General contractor', CBC: 'Building contractor', CRC: 'Residential contractor',
  CCC: 'Roofing contractor', CFC: 'Plumbing contractor', CAC: 'HVAC contractor', CMC: 'Mechanical contractor',
  CPC: 'Pool contractor', CUC: 'Utility contractor', SCC: 'Specialty contractor',
  EC: 'Electrical contractor', ER: 'Electrical contractor',
  RG: 'General contractor', RB: 'Building contractor', RR: 'Residential contractor',
  RC: 'Roofing contractor', RF: 'Plumbing contractor', RA: 'HVAC contractor', RP: 'Pool contractor',
};

const flDbpr = {
  key: 'fl_dbpr',
  files: () => [
    { role: 'construction', name: 'fl-dbpr-construction.csv', url: config.SOURCES.fl_dbpr.files.construction.url },
    { role: 'cosmetology', name: 'fl-dbpr-cosmetology.csv', url: config.SOURCES.fl_dbpr.files.cosmetology.url },
    { role: 'real_estate', name: 'fl-dbpr-re-corp.csv', url: config.SOURCES.fl_dbpr.files.real_estate.url },
  ],
  async stage(ctx) {
    const { normalize: n } = ctx;
    const seen = new Set();
    let kept = 0;

    // 1) Construction contractors (22-column headerless CSV)
    if (ctx.file('construction')) {
      const stream = fs.createReadStream(ctx.file('construction'), { encoding: 'latin1', highWaterMark: 1 << 20 });
      for await (const r of lineRecords(stream)) {
        if (r.length < 21) continue;
        if (ctx.scope.activeOnly && (r[13].trim() !== 'C' || r[14].trim() !== 'A')) continue;
        const st = n.state(r[9]) || 'FL';
        if (st !== 'FL') continue;
        const id = (r[20] || r[12] || '').replace(/\s/g, '');
        if (!id || seen.has(id)) continue;
        const exp = flDate(r[17], n);
        if (ctx.scope.activeOnly && exp && exp < ctx.today) continue;
        const person = n.clean(r[2]);
        const company = n.clean(r[3]);
        const hasCompany = Boolean(company && (!person || !isOwnName(company, person)));
        const name = hasCompany ? company : person;
        if (!name) continue;
        seen.add(id);
        const individual = !hasCompany;
        const code = r[1].trim().toUpperCase();
        const issued = flDate(r[15], n);
        const more = await ctx.put({
          source_id: id,
          kind: 'contractor_licence',
          name: individual ? name : (titleCase(name) || name),
          address: individual ? null : n.clean(r[5]),
          address2: individual ? null : n.clean(r[6]),
          city: titleCase(r[8]),
          state: 'FL',
          zipcode: r[10],
          status: 'ACTIVE',
          valid_from: issued,
          valid_until: exp,
          is_individual: individual,
          is_home_like: true,
          individual_credential: individual,
          identifiers: { licence: id },
          facts: { licence: { type: FL_CONSTR_CODES[code] || 'Construction contractor', since: issued, expires: exp } },
          private_people: hasCompany && person ? [{ name: person, role: 'qualifier' }] : [],
        });
        if (!more) return;
        kept += 1;
      }
    }

    // 2) Cosmetology salons (code CE) and individual cosmetology licensees (CL, FV, FS, FB, ...)
    if (ctx.file('cosmetology')) {
      const stream = fs.createReadStream(ctx.file('cosmetology'), { encoding: 'latin1', highWaterMark: 1 << 20 });
      for await (const r of lineRecords(stream)) {
        if (r.length < 21) continue;
        if (ctx.scope.activeOnly && (r[13].trim() !== 'C' || r[14].trim() !== 'A')) continue;
        const st = n.state(r[9]) || 'FL';
        if (st !== 'FL') continue;
        const id = (r[20] || r[12] || '').replace(/\s/g, '');
        if (!id || seen.has(id)) continue;
        const exp = flDate(r[17], n);
        if (ctx.scope.activeOnly && exp && exp < ctx.today) continue;
        const code = r[1].trim().toUpperCase();
        const isSalon = code === 'CE';
        const rawName = n.clean(r[2]);
        if (!rawName) continue;
        seen.add(id);
        const owner = isSalon ? n.clean(r[5]) : null;
        const street = isSalon ? n.clean(r[6]) : null;
        const addr2 = isSalon ? n.clean(r[7]) : null;
        const individual = !isSalon || looksLikeIndividualSoleProp(owner, rawName, null);
        const issued = flDate(r[15], n);
        const more = await ctx.put({
          source_id: id,
          kind: 'contractor_licence',
          name: individual ? rawName : (titleCase(rawName) || rawName),
          address: individual ? null : street,
          address2: individual ? null : addr2,
          city: titleCase(r[8]),
          state: 'FL',
          zipcode: r[10],
          status: 'ACTIVE',
          valid_from: issued,
          valid_until: exp,
          is_individual: individual,
          is_home_like: individual || undefined,
          individual_credential: !isSalon,
          identifiers: { licence: id },
          facts: { licence: { type: isSalon ? 'Cosmetology salon' : 'Cosmetologist', since: issued, expires: exp } },
          private_people: isSalon && owner ? [{ name: owner, role: 'owner' }] : [],
        });
        if (!more) return;
        kept += 1;
      }
    }

    // 3) Real Estate Corporations & Brokerages (21-column headerless CSV)
    if (ctx.file('real_estate')) {
      const stream = fs.createReadStream(ctx.file('real_estate'), { encoding: 'latin1', highWaterMark: 1 << 20 });
      for await (const r of lineRecords(stream)) {
        if (r.length < 18) continue;
        if (ctx.scope.activeOnly && (!/^current$/i.test(r[12].trim()) || !/^active$/i.test(r[13].trim()))) continue;
        const st = n.state(r[8]) || 'FL';
        if (st !== 'FL') continue;
        const id = (r[17] || r[11] || '').replace(/\s/g, '');
        const name = n.clean(r[2]) || n.clean(r[1]);
        if (!id || !name || seen.has(id)) continue;
        const exp = flDate(r[16], n);
        if (ctx.scope.activeOnly && exp && exp < ctx.today) continue;
        seen.add(id);
        const issued = flDate(r[15], n);
        const more = await ctx.put({
          source_id: id,
          kind: 'contractor_licence',
          name: titleCase(name) || name,
          address: n.clean(r[4]),
          address2: n.clean(r[5]),
          city: titleCase(r[7]),
          state: 'FL',
          zipcode: r[9],
          status: 'ACTIVE',
          valid_from: issued,
          valid_until: exp,
          is_individual: false,
          is_home_like: false,
          individual_credential: false,
          identifiers: { licence: id },
          facts: { licence: { type: 'Real estate brokerage', since: issued, expires: exp } },
          private_people: [],
        });
        if (!more) return;
        kept += 1;
      }
    }
    ctx.rowsRead = kept;
  },
};

// ── 27. New York State Liquor Authority Active Licenses (~58.6k) ─────────────────────────────────────────────────────
const nyLiquor = {
  key: 'ny_liquor',
  files: socrataFiles('ny_liquor', 'active'),
  async stage(ctx) {
    const { normalize: n } = ctx;
    const seen = new Set();
    let kept = 0;
    for await (const row of ctx.csvRows(ctx.file('active'), {
      label: 'New York Liquor Authority file',
      columns: ['licensepermitid', 'description', 'legalname', 'dba', 'actualaddressofpremises',
        'additionaladdressinformation', 'city', 'statename', 'zipcode', 'originalissuedate', 'expirationdate'],
      optional: ['georeference'],
    })) {
      const id = String(row.licensepermitid || '').replace(/\s/g, '');
      const name = n.clean(row.dba) || n.clean(row.legalname);
      if (!id || !name || seen.has(id)) continue;
      const rawSt = String(row.statename || '').trim();
      const st = /new\s*york/i.test(rawSt) ? 'NY' : (n.state(rawSt) || 'NY');
      if (st !== 'NY') continue;
      const exp = n.isoDate(row.expirationdate);
      if (ctx.scope.activeOnly && exp && exp < ctx.today) continue;
      seen.add(id);
      const since = n.isoDate(row.originalissuedate);
      const more = await ctx.put({
        source_id: id,
        kind: 'liquor_licence',
        name: titleCase(name) || name,
        permit: { types: [row.description], ...pointOf(row.georeference) },
        address: row.actualaddressofpremises,
        address2: row.additionaladdressinformation,
        city: titleCase(row.city),
        state: 'NY',
        zipcode: row.zipcode,
        status: 'ACTIVE',
        valid_from: since,
        valid_until: exp,
        is_individual: false,
        is_home_like: false,
        identifiers: { licence: id },
        facts: { trade: { kind: 'liquor', type: titleCase(row.description) || undefined, ...(exp ? { expires: exp } : {}) } },
        private_people: [],
      });
      if (!more) break;
      kept += 1;
    }
    ctx.rowsRead = kept;
  },
};

// ── 28. New York DOS Appearance Enhancement & Barber Businesses (~32.7k active) ──────────────────────────────────────
const nyBeauty = {
  key: 'ny_beauty',
  files: socrataFiles('ny_beauty', 'active'),
  async stage(ctx) {
    const { normalize: n } = ctx;
    const seen = new Set();
    let kept = 0;
    for await (const row of ctx.csvRows(ctx.file('active'), {
      label: 'New York Beauty & Barber Businesses file',
      columns: ['licensenumber', 'licenseholdername', 'businessname', 'businessaddress1', 'businessaddress2',
        'businesscity', 'businessstate', 'businesszip', 'licenseissuedate', 'licenseexpirationdate'],
    })) {
      const st = n.state(row.businessstate) || 'NY';
      if (st !== 'NY') continue;
      const id = String(row.licensenumber || '').replace(/\s/g, '');
      const holder = n.clean(row.licenseholdername);
      const biz = n.clean(row.businessname);
      const name = biz || holder;
      if (!id || !name || seen.has(id)) continue;
      const exp = n.isoDate(row.licenseexpirationdate);
      if (ctx.scope.activeOnly && exp && exp < ctx.today) continue;
      seen.add(id);
      const individual = looksLikeIndividualSoleProp(holder, biz, null);
      const formed = n.isoDate(row.licenseissuedate);
      const more = await ctx.put({
        source_id: id,
        kind: 'registration',
        name: individual ? name : (titleCase(name) || name),
        address: individual ? null : row.businessaddress1,
        address2: individual ? null : row.businessaddress2,
        city: titleCase(row.businesscity),
        state: 'NY',
        zipcode: row.businesszip,
        status: 'ACTIVE',
        valid_from: formed,
        valid_until: exp,
        is_individual: individual,
        is_home_like: individual || undefined,
        individual_credential: false,
        identifiers: { licence: id },
        facts: regFacts({ type: 'Salon / barbershop', formed, standing: 'ACTIVE', jurisdiction: 'NY' }),
        private_people: holder ? [{ name: holder, role: 'licensee' }] : [],
      });
      if (!more) break;
      kept += 1;
    }
    ctx.rowsRead = kept;
  },
};

// ── 29. New York DOL Contractor Registry (~15.6k active) ─────────────────────────────────────────────────────────────
const nyContractors = {
  key: 'ny_contractors',
  files: socrataFiles('ny_contractors', 'active'),
  async stage(ctx) {
    const { normalize: n } = ctx;
    const seen = new Set();
    let kept = 0;
    for await (const row of ctx.csvRows(ctx.file('active'), {
      label: 'New York DOL Contractors file',
      columns: ['certificatenumber', 'businessname', 'dbaname', 'businesstype', 'address', 'address2',
        'city', 'state', 'zipcode', 'phone', 'issueddate', 'expirationdate', 'status'],
      optional: ['businessofficers'],
    })) {
      if (ctx.scope.activeOnly && !/^active$/i.test(String(row.status || '').trim())) continue;
      const st = n.state(row.state) || 'NY';
      if (st !== 'NY') continue;
      const id = String(row.certificatenumber || '').replace(/\s/g, '');
      const dba = n.clean(row.dbaname);
      const legal = n.clean(row.businessname);
      const name = dba || legal;
      if (!id || !name || seen.has(id)) continue;
      seen.add(id);
      const individual = looksLikeIndividualSoleProp(legal, dba, row.businesstype);
      const issued = n.isoDate(row.issueddate);
      const expires = n.isoDate(row.expirationdate);
      const officer = n.clean(row.businessofficers);
      const more = await ctx.put({
        source_id: id,
        kind: 'contractor_licence',
        name: individual ? name : (titleCase(name) || name),
        address: individual ? null : row.address,
        address2: individual ? null : row.address2,
        city: titleCase(row.city),
        state: 'NY',
        zipcode: row.zipcode,
        phone: row.phone,
        status: 'ACTIVE',
        valid_from: issued,
        valid_until: expires,
        is_individual: individual,
        is_home_like: true,
        individual_credential: false,
        identifiers: { licence: id },
        facts: { licence: { type: 'Contractor', since: issued, expires } },
        private_people: officer ? [{ name: officer, role: 'officer' }] : [],
      });
      if (!more) break;
      kept += 1;
    }
    ctx.rowsRead = kept;
  },
};

// ── 30. New York Retail Food Stores (~23.7k active groceries, markets, delis) ────────────────────────────────────────
const nyFoodRetail = {
  key: 'ny_food_retail',
  files: socrataFiles('ny_food_retail', 'active'),
  async stage(ctx) {
    const { normalize: n } = ctx;
    const seen = new Set();
    let kept = 0;
    for await (const row of ctx.csvRows(ctx.file('active'), {
      label: 'New York Retail Food Stores file',
      columns: ['licensenumber', 'operationtype', 'entityname', 'dbaname', 'streetnumber', 'streetname',
        'addressline2', 'city', 'state', 'zipcode'],
      optional: ['georeference'],
    })) {
      const st = n.state(row.state) || 'NY';
      if (st !== 'NY') continue;
      const id = String(row.licensenumber || '').replace(/\s/g, '');
      const name = n.clean(row.dbaname) || n.clean(row.entityname);
      if (!id || !name || seen.has(id)) continue;
      seen.add(id);
      const street = [row.streetnumber, row.streetname].map((v) => String(v || '').trim()).filter(Boolean).join(' ');
      const more = await ctx.put({
        source_id: id,
        kind: 'registration',
        name: titleCase(name) || name,
        permit: { types: [row.operationtype], ...pointOf(row.georeference) },
        address: street,
        // Some second lines are only "###".
        address2: /[a-z\d]/i.test(row.addressline2) ? row.addressline2 : null,
        city: titleCase(row.city),
        state: 'NY',
        zipcode: row.zipcode,
        status: 'ACTIVE',
        is_individual: false,
        is_home_like: false,
        identifiers: { licence: id },
        facts: regFacts({ type: 'Retail food store', standing: 'ACTIVE', jurisdiction: 'NY' }),
        private_people: [],
      });
      if (!more) break;
      kept += 1;
    }
    ctx.rowsRead = kept;
  },
};

// ── 31. New York Food Service Establishments Outside NYC (~21.6k) ────────────────────────────────────────────────────
const nyFoodService = {
  key: 'ny_food_service',
  files: socrataFiles('ny_food_service', 'inspections'),
  async stage(ctx) {
    const { normalize: n } = ctx;
    const cutoff = new Date(Date.now() - 3 * 365 * 86400000).toISOString().slice(0, 10);
    const latest = new Map();
    for await (const row of ctx.csvRows(ctx.file('inspections'), {
      label: 'New York Food Service Establishments file',
      columns: ['nyshealthoperationid', 'facility', 'description', 'facilityaddress', 'city', 'zipcode', 'lastinspected',
        'permitexpirationdate'],
      optional: ['permitteddba', 'permittedcorpname', 'permoperatorlastname', 'permoperatorfirstname', 'foodservicefacilitystate', 'location1'],
    })) {
      const id = String(row.nyshealthoperationid || '').replace(/\s/g, '');
      const name = n.clean(row.permitteddba) || n.clean(row.facility) || n.clean(row.permittedcorpname);
      if (!id || !name) continue;
      const st = n.state(row.foodservicefacilitystate) || 'NY';
      if (st !== 'NY') continue;
      const date = n.isoDate(row.lastinspected) || '';
      const exp = n.isoDate(row.permitexpirationdate) || '';
      const prev = latest.get(id);
      if (!prev || date >= prev.date) {
        const op = [row.permoperatorfirstname, row.permoperatorlastname].map(n.clean).filter(Boolean).join(' ');
        latest.set(id, {
          id,
          name,
          date,
          exp,
          type: n.clean(row.description),
          point: /\(?(-?\d+\.\d+)[, ]+(-?\d+\.\d+)\)?\s*$/.exec(row.location1 || ''),
          address: row.facilityaddress,
          city: row.city,
          zipcode: row.zipcode,
          op,
        });
      }
    }
    let kept = 0;
    for (const item of latest.values()) {
      const expired = item.exp && item.exp < ctx.today;
      const stale = item.date && item.date < cutoff;
      if (ctx.scope.activeOnly && expired && (!item.date || stale)) continue;
      if (ctx.scope.activeOnly && !item.exp && stale) continue;
      const more = await ctx.put({
        source_id: item.id,
        kind: 'registration',
        name: titleCase(item.name) || item.name,
        permit: item.date ? { types: [item.type], ...(item.point ? { lat: item.point[1], lng: item.point[2] } : {}) } : null,
        address: item.address,
        city: titleCase(item.city),
        state: 'NY',
        zipcode: item.zipcode,
        status: 'ACTIVE',
        valid_until: item.exp || null,
        source_updated_at: item.date || null,
        is_individual: false,
        is_home_like: false,
        identifiers: { licence: item.id },
        facts: {
          registration: { entity_type: 'Food establishment' },
          ...(item.date ? { inspection: { last_date: item.date } } : {}),
        },
        private_people: item.op ? [{ name: item.op, role: 'operator' }] : [],
      });
      if (!more) break;
      kept += 1;
    }
    ctx.rowsRead = kept;
  },
};

// ── 32. New York DOS Active Real Estate Brokers & Salespersons (~43k brokerages + ~103k individuals) ─────────────────
const nyRealestate = {
  key: 'ny_realestate',
  files: socrataFiles('ny_realestate', 'active'),
  async stage(ctx) {
    const { normalize: n } = ctx;
    const seen = new Set();
    let kept = 0;
    for await (const row of ctx.csvRows(ctx.file('active'), {
      label: 'New York Real Estate Licenses file',
      columns: ['licensenumber', 'licensetype', 'licenseholdername', 'licenseexpirationdate', 'businessname',
        'businessaddress1', 'businessaddress2', 'businesscity', 'businessstate', 'businesszip'],
    })) {
      const st = n.state(row.businessstate) || 'NY';
      if (st !== 'NY') continue;
      const id = String(row.licensenumber || '').replace(/\s/g, '');
      const holder = n.clean(row.licenseholdername);
      const biz = n.clean(row.businessname);
      if (!id || seen.has(id)) continue;
      const exp = n.isoDate(row.licenseexpirationdate);
      if (ctx.scope.activeOnly && exp && exp < ctx.today) continue;
      const licType = n.clean(row.licensetype) || '';
      const isOffice = /office|corporate|limited liability|tradename|partnership/i.test(licType);
      const individual = !isOffice || (!biz && looksLikePersonName(holder));
      const name = individual ? (holder || biz) : (biz || holder);
      if (!name) continue;
      seen.add(id);
      const more = await ctx.put({
        source_id: id,
        kind: 'contractor_licence',
        name: individual ? name : (titleCase(name) || name),
        address: individual ? null : row.businessaddress1,
        address2: individual ? null : row.businessaddress2,
        city: titleCase(row.businesscity),
        state: 'NY',
        zipcode: row.businesszip,
        status: 'ACTIVE',
        valid_until: exp,
        is_individual: individual,
        is_home_like: individual || undefined,
        individual_credential: individual,
        identifiers: { licence: id },
        facts: { licence: { type: isOffice ? 'Real estate brokerage' : 'Real estate license', ...(exp ? { expires: exp } : {}) } },
        private_people: !individual && holder ? [{ name: holder, role: 'broker' }] : [],
      });
      if (!more) break;
      kept += 1;
    }
    ctx.rowsRead = kept;
  },
};

// ── 33. Missouri Active Alcohol Licenses (~20k+ unique establishments) ───────────────────────────────────────────────
const moLiquor = {
  key: 'mo_liquor',
  files: socrataFiles('mo_liquor', 'active'),
  async stage(ctx) {
    const { normalize: n } = ctx;
    const seen = new Set();
    let kept = 0;
    for await (const row of ctx.csvRows(ctx.file('active'), {
      label: 'Missouri Active Alcohol Licenses file',
      columns: ['licensee', 'dbaname', 'streetnumber', 'street', 'city', 'state', 'zipcode',
        'phonenumber', 'primarylicense', 'primarytype'],
      optional: ['name'],
    })) {
      const id = String(row.primarylicense || '').replace(/\s/g, '');
      const name = n.clean(row.dbaname) || n.clean(row.licensee);
      if (!id || !name || seen.has(id)) continue;
      const rawSt = String(row.state || '').trim();
      const st = /missouri/i.test(rawSt) ? 'MO' : (n.state(rawSt) || 'MO');
      if (st !== 'MO') continue;
      seen.add(id);
      const street = [row.streetnumber, row.street].map((v) => String(v || '').trim()).filter(Boolean).join(' ');
      const mgr = n.clean(row.name);
      const more = await ctx.put({
        source_id: id,
        kind: 'liquor_licence',
        name: titleCase(name) || name,
        permit: { types: [row.primarytype] },
        address: street,
        city: titleCase(row.city),
        state: 'MO',
        zipcode: row.zipcode,
        phone: row.phonenumber,
        status: 'ACTIVE',
        is_individual: false,
        is_home_like: false,
        identifiers: { licence: id },
        facts: { trade: { kind: 'liquor', type: titleCase(row.primarytype) || undefined } },
        private_people: mgr ? [{ name: mgr, role: 'manager' }] : [],
      });
      if (!more) break;
      kept += 1;
    }
    ctx.rowsRead = kept;
  },
};

// ── 34. Alaska Statewide Active Business Licenses (~85.9k, via DCCED ArcGIS MapServer; Owners never fetched) ─────────
const AK_FIELDS = 'OBJECTID,LicenseNumber,BusinessName,IssueDate,ExpireDate,PhysicalLine1,PhysicalLine2,PhysicalCity,PhysicalState,PhysicalZipOut,MailingLine1,MailingLine2,MailingCity,MailingState,MailingZipOut';

const akBiz = {
  key: 'ak_biz',
  files: () => [{
    role: 'active',
    name: 'ak-biz.ndjson',
    fetch: (dest) => arcgisQueryToFile({
      url: config.SOURCES.ak_biz.files.active.url,
      where: "Status='Active'",
      outFields: AK_FIELDS,
      oidField: 'OBJECTID',
      pageSize: 2000,
      maxPages: 120,
      dest,
      label: 'Alaska Business Licenses',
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
      const id = String(row.LicenseNumber || '').replace(/\s/g, '');
      const name = n.clean(row.BusinessName);
      if (!id || !name || seen.has(id)) continue;
      const st = n.state(row.PhysicalState || row.MailingState) || 'AK';
      if (st !== 'AK') continue;
      const exp = msToIso(row.ExpireDate);
      if (ctx.scope.activeOnly && exp && exp < ctx.today) continue;
      seen.add(id);
      const individual = looksLikeIndividualSoleProp(name, null, null);
      const formed = msToIso(row.IssueDate);
      const more = await ctx.put({
        source_id: id,
        kind: 'registration',
        name: individual ? name : (titleCase(name) || name),
        address: individual ? null : (n.clean(row.PhysicalLine1) || row.MailingLine1),
        address2: individual ? null : (n.clean(row.PhysicalLine2) || row.MailingLine2),
        city: titleCase(row.PhysicalCity || row.MailingCity),
        state: 'AK',
        zipcode: row.PhysicalZipOut || row.MailingZipOut,
        status: 'ACTIVE',
        valid_from: formed,
        valid_until: exp,
        is_individual: individual,
        is_home_like: individual || undefined,
        individual_credential: false,
        identifiers: { licence: id },
        facts: regFacts({ type: 'Business license', formed, standing: 'ACTIVE', jurisdiction: 'AK' }),
        private_people: [],
      });
      if (!more) break;
      kept += 1;
    }
    ctx.rowsRead = kept;
  },
};

// ── 35. Florida DBPR Hotels & Restaurants (districts 1-7; commercial food + hotels/motels/B&Bs only) ─────────────────
async function fetchFlHrDistricts(templateUrl, dest, label) {
  const out = fs.createWriteStream(dest, { highWaterMark: 1 << 20 });
  let wroteHeader = false;
  try {
    for (let d = 1; d <= 7; d += 1) {
      const url = templateUrl.replace('{district}', String(d));
      const res = await fetch(url, {
        headers: { 'User-Agent': 'PantopusCatalog/1.0' },
        signal: AbortSignal.timeout(90000),
      });
      if (!res.ok) throw new Error(`${label} district ${d} answered HTTP ${res.status}`);
      const text = Buffer.from(await res.arrayBuffer()).toString('latin1');
      const nl = text.indexOf('\n');
      if (nl < 0) continue;
      const chunk = wroteHeader ? text.slice(nl + 1) : text;
      wroteHeader = true;
      if (!out.write(chunk.endsWith('\n') ? chunk : `${chunk}\n`)) {
        await new Promise((resolve) => out.once('drain', resolve));
      }
    }
  } finally {
    await new Promise((resolve, reject) => out.end((err) => (err ? reject(err) : resolve())));
  }
}

const FL_HR_FOOD_LABELS = {
  SEAT: 'Restaurant', NOST: 'Restaurant', MFDV: 'Mobile food', CATR: 'Caterer', HTDG: 'Food cart',
};
const FL_HR_LODGE_LABELS = {
  HOTL: 'Hotel', MOTL: 'Motel', BNB: 'Bed and breakfast',
};

const flDbprHr = {
  key: 'fl_dbpr_hr',
  files: () => [
    { role: 'food', name: 'fl-hr-food.csv', fetch: (dest) => fetchFlHrDistricts(config.SOURCES.fl_dbpr_hr.files.food.url, dest, 'FL DBPR food') },
    { role: 'lodging', name: 'fl-hr-lodging.csv', fetch: (dest) => fetchFlHrDistricts(config.SOURCES.fl_dbpr_hr.files.lodging.url, dest, 'FL DBPR lodging') },
  ],
  async stage(ctx) {
    const { normalize: n } = ctx;
    const seen = new Set();
    let kept = 0;

    for (const [role, isLodging] of [['food', false], ['lodging', true]]) {
      const filePath = ctx.file(role);
      if (!filePath) continue;
      for await (const row of ctx.csvRows(filePath, {
        label: `FL DBPR ${role}`,
        oneRowPerLine: true,
        columns: ['licensenumber', 'licenseename', 'businessname', 'rankcode', 'primarystatuscode',
          'licenseexpirydate', 'locationstreetaddress', 'locationcity', 'locationstatecode', 'locationzipcode'],
        optional: ['locationaddressline2', 'primaryphonenumber', 'secondaryphonenumber', 'lastinspectiondate'],
      })) {
        if (ctx.scope.activeOnly && String(row.primarystatuscode || '').trim() !== '20') continue;
        const rank = String(row.rankcode || '').trim().toUpperCase();
        // For lodging, keep commercial hotels/motels/B&Bs only (skip residential apartments & vacation-rental homes/condos).
        if (isLodging && !FL_HR_LODGE_LABELS[rank]) continue;
        const st = n.state(row.locationstatecode) || 'FL';
        if (st !== 'FL') continue;
        const id = String(row.licensenumber || '').replace(/\s/g, '');
        const dba = n.clean(row.businessname);
        const legal = n.clean(row.licenseename);
        const name = dba || legal;
        if (!id || !name || seen.has(id)) continue;
        const exp = n.isoDate(row.licenseexpirydate);
        if (ctx.scope.activeOnly && exp && exp < ctx.today) continue;
        seen.add(id);
        const isMobile = !isLodging && (rank === 'MFDV' || rank === 'HTDG' || rank === 'CATR');
        const inspected = n.isoDate(row.lastinspectiondate);
        const lastInsp = inspected && inspected <= ctx.today ? inspected : null;
        const entityType = isLodging ? FL_HR_LODGE_LABELS[rank] : (FL_HR_FOOD_LABELS[rank] || 'Food establishment');
        const more = await ctx.put({
          source_id: id,
          kind: 'registration',
          name: titleCase(name) || name,
          // Licensed and not yet inspected is not yet open.
          permit: lastInsp ? { types: [rank] } : null,
          address: row.locationstreetaddress,
          address2: row.locationaddressline2,
          city: titleCase(row.locationcity),
          state: 'FL',
          zipcode: row.locationzipcode,
          phone: row.secondaryphonenumber || row.primaryphonenumber,
          status: 'ACTIVE',
          valid_until: exp,
          source_updated_at: lastInsp || null,
          is_individual: false,
          is_home_like: isMobile || false,
          identifiers: { licence: id },
          facts: {
            registration: { entity_type: entityType },
            ...(lastInsp ? { inspection: { last_date: lastInsp } } : {}),
          },
          private_people: legal && dba && looksLikePersonName(legal) ? [{ name: legal, role: 'licensee' }] : [],
        });
        if (!more) return;
        kept += 1;
      }
    }
    ctx.rowsRead = kept;
  },
};

// ── 36. New York Registered Retail Tobacco & Vapor Dealers (~22.7k active) ───────────────────────────────────────────
const nyTobacco = {
  key: 'ny_tobacco',
  files: socrataFiles('ny_tobacco', 'active'),
  async stage(ctx) {
    const { normalize: n } = ctx;
    const seen = new Set();
    let kept = 0;
    for await (const row of ctx.csvRows(ctx.file('active'), {
      label: 'New York Retail Tobacco Dealers file',
      columns: ['licensenumber', 'businessname', 'dba', 'streetaddress', 'city', 'state', 'zip'],
      optional: ['seqnumber', 'revocationorsuspensionstartdate', 'revocationorsuspensionenddate'],
    })) {
      if (ctx.scope.activeOnly && n.clean(row.revocationorsuspensionstartdate)) {
        const end = n.isoDate(row.revocationorsuspensionenddate);
        if (!end || end >= ctx.today) continue;
      }
      const st = n.state(row.state) || 'NY';
      if (st !== 'NY') continue;
      const baseId = String(row.licensenumber || '').replace(/\s/g, '');
      const seq = String(row.seqnumber || '').replace(/\s/g, '');
      const id = seq && seq !== '0' ? `${baseId}-${seq}` : baseId;
      const dba = n.clean(row.dba);
      const legal = n.clean(row.businessname);
      const name = dba || legal;
      if (!id || !name || seen.has(id)) continue;
      seen.add(id);
      const individual = looksLikeIndividualSoleProp(legal, dba, null);
      const more = await ctx.put({
        source_id: id,
        kind: 'registration',
        name: individual ? name : (titleCase(name) || name),
        address: individual ? null : row.streetaddress,
        city: titleCase(row.city),
        state: 'NY',
        zipcode: row.zip,
        status: 'ACTIVE',
        is_individual: individual,
        is_home_like: individual || false,
        individual_credential: false,
        identifiers: { licence: id },
        facts: regFacts({ type: 'Retail store', standing: 'ACTIVE', jurisdiction: 'NY' }),
        private_people: [],
      });
      if (!more) break;
      kept += 1;
    }
    ctx.rowsRead = kept;
  },
};

// ── 37. New York Office of Cannabis Management Active Licenses ───────────────────────────────────────────────────────
const nyCannabis = {
  key: 'ny_cannabis',
  files: socrataFiles('ny_cannabis', 'active'),
  async stage(ctx) {
    const { normalize: n } = ctx;
    const seen = new Set();
    let kept = 0;
    for await (const row of ctx.csvRows(ctx.file('active'), {
      label: 'New York OCM Cannabis Licenses file',
      columns: ['licensenumber', 'licensetype', 'licensestatus', 'entityname', 'dba',
        'addressline1', 'addressline2', 'city', 'state', 'zipcode', 'issueddate', 'expirationdate'],
      optional: ['businesswebsite', 'primarycontactname'],
    })) {
      if (ctx.scope.activeOnly && !/^active$/i.test(String(row.licensestatus || '').trim())) continue;
      const st = n.state(row.state) || 'NY';
      if (st !== 'NY') continue;
      const id = String(row.licensenumber || '').replace(/\s/g, '');
      const dba = n.clean(row.dba);
      const legal = n.clean(row.entityname);
      const name = dba || legal;
      if (!id || !name || seen.has(id)) continue;
      const exp = n.isoDate(row.expirationdate);
      if (ctx.scope.activeOnly && exp && exp < ctx.today) continue;
      seen.add(id);
      const contact = n.clean(row.primarycontactname);
      const more = await ctx.put({
        source_id: id,
        kind: 'liquor_licence',
        name: titleCase(name) || name,
        address: row.addressline1,
        address2: row.addressline2,
        city: titleCase(row.city),
        state: 'NY',
        zipcode: row.zipcode,
        website_domain: domainOf(row.businesswebsite),
        status: 'ACTIVE',
        valid_from: n.isoDate(row.issueddate),
        valid_until: exp,
        is_individual: false,
        is_home_like: false,
        identifiers: { licence: id },
        facts: { trade: { kind: 'cannabis', type: titleCase(row.licensetype) || undefined, ...(exp ? { expires: exp } : {}) } },
        private_people: contact ? [{ name: contact, role: 'contact' }] : [],
      });
      if (!more) break;
      kept += 1;
    }
    ctx.rowsRead = kept;
  },
};

module.exports = {
  pa_dos: paDos,
  pa_sales_tax: paSalesTax,
  pa_childcare: paChildcare,
  tx_franchise: txFranchise,
  tx_sales_tax: txSalesTax,
  tx_childcare: txChildcare,
  la_businesses: laBusinesses,
  sf_businesses: sfBusinesses,
  seattle_biz: seattleBiz,
  de_biz: deBiz,
  de_prof: deProf,
  de_childcare: deChildcare,
  co_tradenames: coTradenames,
  co_dora: coDora,
  co_childcare: coChildcare,
  denver_biz: denverBiz,
  ct_dcp: ctDcp,
  or_bcd: orBcd,
  wa_cpa: waCpa,
  kcmo_biz: kcmoBiz,
  brla_biz: brlaBiz,
  dc_bbl: dcBbl,
  dc_corp: dcCorp,
  tx_tdlr: txTdlr,
  tx_insurance: txInsurance,
  fl_dbpr: flDbpr,
  ny_liquor: nyLiquor,
  ny_beauty: nyBeauty,
  ny_contractors: nyContractors,
  ny_food_retail: nyFoodRetail,
  ny_food_service: nyFoodService,
  ny_realestate: nyRealestate,
  mo_liquor: moLiquor,
  ak_biz: akBiz,
  fl_dbpr_hr: flDbprHr,
  ny_tobacco: nyTobacco,
  ny_cannabis: nyCannabis,
};
