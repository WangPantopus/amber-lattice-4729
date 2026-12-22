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

const config = require('../../../config/publicRecordSources');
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

/** A sole proprietor listed under their own name, with no trade name of their own to search by. */
function looksLikeIndividualSoleProp(legalName, dbaName, ownershipType) {
  const legal = String(legalName || '').trim();
  const dba = String(dbaName || '').trim();
  const distinctDba = Boolean(dba) && dba.toLowerCase() !== legal.toLowerCase();
  const sole = /sole\s*prop|individual|person|natural/i.test(String(ownershipType || ''));
  if (distinctDba && legal) return isOwnName(dba, legal) && (sole || looksLikePersonName(legal));
  const text = dba || legal;
  if (!text || isOrgName(text)) return false;
  // "LAST, FIRST" is a person's name whatever the words.
  return sole || /^[A-Z][A-Z'-]+,\s*[A-Z][A-Z'-]+(\s+[A-Z]\.?)?$/i.test(text) || looksLikePersonName(text);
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
          type: titleCase(row.businessactivity) || 'Business licence',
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
        facts: { licence: { type: titleCase(row.licensetype) || 'Professional licence', since: issued, expires } },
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
      const type = titleCase(row.subcategory || row.specialty || row.title || row.licenseprefix) || 'Professional licence';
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
          type: titleCase(row.licensesubtype || row.licensetype) || 'Business licence',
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
        facts: { licence: { type: titleCase(row.credential || row.credentialtype) || 'State licence', since: issued, expires } },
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
        facts: { licence: { type: titleCase(row.lictype || row.profession) || 'Trade licence', expires } },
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
        facts: regFacts({ type: titleCase(row.businesstype) || 'Business licence', standing: 'ACTIVE', jurisdiction: 'MO' }),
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
          type: titleCase(row.BUSINESSACTIVITY) || entityKind(row.ENTITYTYPE) || 'Business licence',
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
};
