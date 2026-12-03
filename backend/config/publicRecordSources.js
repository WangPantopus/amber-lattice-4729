/**
 * The public records Pantopus reads into PublicBusinessRecord (fast business onboarding, Layer B): where each comes
 * from, what its own page says we may do with it, how often it changes, and how much of it this server keeps.
 *
 * Contract rule 5 (docs/product/business-graph/03-business-file-contract.md): a source's terms are written here beside
 * its address, and a source whose terms are not verified is not loaded (services/publicRecords refuses it). Every
 * `terms.read_on` is the day the licence shown on the source's own page was read; read it again before changing a URL.
 *
 * Socrata portals (data.wa.gov, data.oregon.gov, …): whole files come from /api/v3/views/<id>/export.csv. The older
 * /api/views/<id>/rows.csv export answers 410 Gone on data.oregon.gov and announces its sunset for 2026-12-22 everywhere
 * (its Sunset header, read 2026-12-02).
 *
 * Environment (all optional; nothing is loaded on a server until the founder sets the first one):
 *   PUBLIC_RECORDS_LOAD           Which sources the nightly job loads: a comma list of source keys, or `all`. Empty or
 *                                 `off` (the default): the job does nothing. The local CLI (scripts/public-records) loads
 *                                 whatever it is asked to, whatever this says.
 *   PUBLIC_RECORDS_STATES         Which states a national source keeps, and which states' own registries load (comma
 *                                 list of two-letter codes, or `ALL`). Default: the launch states, WA,OR, so NY, CO, CT
 *                                 and FL registries stay off. Per national source: PUBLIC_RECORDS_<SOURCE>_STATES.
 *                                 A source with its own `default_states` (the IRS file: every state, by the founder's
 *                                 decision of 2026-12-03) keeps it whatever PUBLIC_RECORDS_STATES says, so widening the
 *                                 others to a new market never narrows it; only its own PUBLIC_RECORDS_<SOURCE>_STATES
 *                                 (or the CLI's --states) narrows it.
 *   PUBLIC_RECORDS_NPPES_TYPES    `organization`, `individual` or both (default both): which NPPES entity types to keep.
 *   PUBLIC_RECORDS_ACTIVE_ONLY    `0` keeps a national source's inactive rows too (default: active rows only).
 *   BUSINESS_CATALOG_BUCKET       The private bucket the untouched copy of each download goes to first
 *                                 (raw/<source>/<YYYY-MM-DD>/). Unset: no copy is kept, and the load goes on.
 */

const LAUNCH_STATES = ['WA', 'OR'];

// The licence labels as each page shows them, so the manifest says exactly what was read.
const PDDL = 'Open Data Commons Public Domain Dedication and License (PDDL) 1.0';
const PUBLIC_DOMAIN = 'Public Domain';
const US_GOV = 'Public Domain U.S. Government';
const FEDERAL_WORK = 'No licence shown; a work of the U.S. federal government, public domain under 17 U.S.C. 105';
const NO_LABEL = 'No licence shown on the dataset page';

/**
 * One entry per `PublicBusinessRecord.source` value (contract §2).
 *   label          sourceLabel(): what the apps show beside a fact from it
 *   kind           PublicBusinessRecord.kind for its rows
 *   wave           1 (launch) or 2 (national depth), plan Layer B
 *   cadence        how often the job reads it: 'nightly' | 'weekly' | 'monthly' | 'quarterly'
 *   national       true: a national file, kept only for the states in scope (PUBLIC_RECORDS_STATES)
 *   default_states a national source's own default scope instead of the launch states ('ALL' or a list)
 *   fetch          'download' (the job fetches it) | 'manual' (an operator downloads it; the CLI reads the file)
 *   files          what is read, each with its own page and terms
 *   terms_verified the loader refuses a source without it (the local CLI can pass --allow-unverified-terms)
 *   legal_check    true: listed for the founder's legal check before production (LEGAL_CHECK below says why)
 */
const SOURCES = {
  wa_lni_contractor: {
    label: 'Washington L&I',
    kind: 'contractor_licence',
    publisher: 'Washington State Department of Labor & Industries',
    wave: 1,
    cadence: 'nightly',
    national: false,
    state: 'WA',
    fetch: 'download',
    files: {
      general: {
        dataset: 'data.wa.gov/m8qx-ubtq',
        page: 'https://data.wa.gov/d/m8qx-ubtq',
        url: 'https://data.wa.gov/api/v3/views/m8qx-ubtq/export.csv',
        holds: 'Name, licence, type, specialties, address, phone, UBI, status and dates; one row per licence',
        terms: { licence: PDDL, link: 'http://opendatacommons.org/licenses/pddl/1.0/', read_on: '2026-12-02' },
      },
      principals: {
        dataset: 'data.wa.gov/4xk5-x9j6',
        page: 'https://data.wa.gov/d/4xk5-x9j6',
        url: 'https://data.wa.gov/api/v3/views/4xk5-x9j6/export.csv',
        holds: 'Owner and principal names: private_people only. RCW 42.56.070(8) bars using lists of individuals for commercial contact',
        terms: { licence: PDDL, link: 'http://opendatacommons.org/licenses/pddl/1.0/', read_on: '2026-12-02' },
      },
      insurance: {
        dataset: 'data.wa.gov/ciwg-agsx',
        page: 'https://data.wa.gov/d/ciwg-agsx',
        url: 'https://data.wa.gov/api/v3/views/ciwg-agsx/export.csv',
        holds: 'Liability insurance: company, amount, effective, expiration and cancel dates (facts.insurance)',
        terms: { licence: PUBLIC_DOMAIN, read_on: '2026-12-02' },
      },
      bond: {
        dataset: 'data.wa.gov/bzff-4fmt',
        page: 'https://data.wa.gov/d/bzff-4fmt',
        url: 'https://data.wa.gov/api/v3/views/bzff-4fmt/export.csv',
        holds: 'Contractor bond: surety, amount, effective, expiration, cancel and impaired dates (facts.bond)',
        terms: {
          licence: NO_LABEL,
          read_on: '2026-12-02',
          note: 'The only one of the four L&I files with no licence label. Treated like its three public-domain sister '
            + 'files (same agency, same licences, published together), as docs/product/business-graph/07-data-design.md '
            + '§2.1 decided, until L&I says otherwise. Listed for the founder\'s legal check.',
        },
      },
    },
    terms_verified: true,
    legal_check: true,
  },

  or_ccb: {
    label: 'Oregon CCB',
    kind: 'contractor_licence',
    publisher: 'Oregon Construction Contractors Board',
    wave: 1,
    cadence: 'nightly',
    national: false,
    state: 'OR',
    fetch: 'download',
    files: {
      active: {
        dataset: 'data.oregon.gov/g77e-6bhs',
        page: 'https://data.oregon.gov/d/g77e-6bhs',
        url: 'https://data.oregon.gov/api/v3/views/g77e-6bhs/export.csv',
        holds: 'Active licences with bond and insurance in the same row; a licence repeats once per extra person or '
          + 'endorsement (56,688 rows, 45,842 licences on 2026-11-11)',
        terms: { licence: US_GOV, link: 'https://www.usa.gov/government-works', read_on: '2026-12-02' },
      },
    },
    terms_verified: true,
    legal_check: false,
  },

  irs_eo_bmf: {
    label: 'IRS exempt organizations',
    kind: 'nonprofit',
    publisher: 'Internal Revenue Service',
    wave: 1,
    cadence: 'monthly',
    national: true,
    // Nationwide by the founder's decision (2026-12-03, after the size measurements: about 1.98M rows, 1.6 GB with its
    // indexes), so any US nonprofit can be verified by its EIN. Every other national source keeps the launch states.
    default_states: 'ALL',
    fetch: 'download',
    files: {
      by_state: {
        page: 'https://www.irs.gov/charities-non-profits/exempt-organizations-business-master-file-extract-eo-bmf',
        // One file per state (lower-case postal code), plus eo_pr.csv and eo_xx.csv (international).
        url: 'https://www.irs.gov/pub/irs-soi/eo_{state}.csv',
        holds: 'EIN, legal name, in-care-of name (private_people), street, city, state, ZIP, subsection, '
          + 'deductibility, ruling date, foundation code, NTEE code. 1,984,891 records posted 2026-11-10. Loaded for '
          + 'every state, DC, Puerto Rico and the US territories (the four region files); rows with no US state '
          + '(international) or a military-mail state (AA, AE, AP) and the freely associated states are skipped',
        terms: { licence: FEDERAL_WORK, read_on: '2026-12-02' },
      },
    },
    terms_verified: true,
    legal_check: false,
  },

  nppes: {
    label: 'NPPES (CMS)',
    kind: 'health_credential',
    publisher: 'Centers for Medicare & Medicaid Services',
    wave: 2,
    cadence: 'monthly',
    national: true,
    fetch: 'download',
    files: {
      monthly: {
        page: 'https://download.cms.gov/nppes/NPI_Files.html',
        // The monthly full file, version 2; {Month} and {year} are the release's (e.g. November_2026).
        url: 'https://download.cms.gov/nppes/NPPES_Data_Dissemination_{Month}_{year}_V2.zip',
        holds: 'Every NPI: entity type, organisation or provider name, practice address and phone, taxonomies, '
          + 'deactivation date. About 1.1 GB zipped (1,079.11 MB for November 2026)',
        terms: {
          licence: FEDERAL_WORK,
          read_on: '2026-12-02',
          note: 'CMS publishes it as the FOIA-disclosable NPPES data. The page warns an NPI does not show a provider '
            + 'is licensed, so a record from it is never shown as a licence.',
        },
      },
    },
    terms_verified: true,
    legal_check: false,
  },

  fmcsa: {
    label: 'FMCSA',
    kind: 'carrier',
    publisher: 'Federal Motor Carrier Safety Administration',
    wave: 2,
    cadence: 'monthly',
    national: true,
    fetch: 'download',
    files: {
      census: {
        dataset: 'data.transportation.gov/az4n-8mr2',
        page: 'https://data.transportation.gov/d/az4n-8mr2',
        // Read through the dataset's query API, by state, so a two-state scope never downloads the country.
        api: 'https://data.transportation.gov/resource/az4n-8mr2.json',
        url: 'https://data.transportation.gov/api/v3/views/az4n-8mr2/export.csv',
        holds: 'USDOT number, legal and DBA name, physical address, phone, operation, fleet and driver counts, '
          + 'safety rating, MCS-150 date. Company officers go to private_people',
        terms: {
          licence: FEDERAL_WORK,
          read_on: '2026-12-02',
          note: 'The dataset page shows no licence label; its metadata says "Rights: public".',
        },
      },
    },
    terms_verified: true,
    legal_check: false,
  },

  or_sos: {
    label: 'Oregon Secretary of State',
    kind: 'registration',
    publisher: 'Oregon Secretary of State, Corporation Division',
    wave: 2,
    cadence: 'weekly',
    national: false,
    state: 'OR',
    fetch: 'download',
    files: {
      active: {
        dataset: 'data.oregon.gov/tckn-sxa6',
        page: 'https://data.oregon.gov/d/tckn-sxa6',
        api: 'https://data.oregon.gov/resource/tckn-sxa6.json',
        url: 'https://data.oregon.gov/api/v3/views/tckn-sxa6/export.csv',
        holds: 'Active businesses, one row per associated name (principal place, mailing address, registered agent, '
          + 'authorized representative); person names go to private_people',
        terms: { licence: NO_LABEL, read_on: '2026-12-02' },
      },
    },
    terms_verified: false,
    legal_check: true,
  },

  ny_dos: {
    label: 'New York Department of State',
    kind: 'registration',
    publisher: 'New York Department of State, Division of Corporations',
    wave: 2,
    cadence: 'monthly',
    national: false,
    state: 'NY',
    fetch: 'download',
    files: {
      active: {
        dataset: 'data.ny.gov/n9v6-gdp6',
        page: 'https://data.ny.gov/d/n9v6-gdp6',
        api: 'https://data.ny.gov/resource/n9v6-gdp6.json',
        url: 'https://data.ny.gov/api/v3/views/n9v6-gdp6/export.csv',
        holds: 'Active corporations: DOS id, name, filing date, entity type, location address; chairman and '
          + 'process names go to private_people',
        terms: { licence: NO_LABEL, read_on: '2026-12-02' },
      },
    },
    terms_verified: false,
    legal_check: true,
  },

  co_sos: {
    label: 'Colorado Secretary of State',
    kind: 'registration',
    publisher: 'Colorado Department of State',
    wave: 2,
    cadence: 'monthly',
    national: false,
    state: 'CO',
    fetch: 'download',
    files: {
      entities: {
        dataset: 'data.colorado.gov/4ykn-tg5h',
        page: 'https://data.colorado.gov/d/4ykn-tg5h',
        api: 'https://data.colorado.gov/resource/4ykn-tg5h.json',
        url: 'https://data.colorado.gov/api/v3/views/4ykn-tg5h/export.csv',
        holds: 'Business entities: id, name, status, type, formation date, principal address; agent names go to '
          + 'private_people',
        terms: { licence: PUBLIC_DOMAIN, read_on: '2026-12-02' },
      },
    },
    terms_verified: true,
    legal_check: false,
  },

  ct_sos: {
    label: 'Connecticut Secretary of the State',
    kind: 'registration',
    publisher: 'Connecticut Secretary of the State',
    wave: 2,
    cadence: 'monthly',
    national: false,
    state: 'CT',
    fetch: 'download',
    files: {
      master: {
        dataset: 'data.ct.gov/n7gp-d28j',
        page: 'https://data.ct.gov/d/n7gp-d28j',
        api: 'https://data.ct.gov/resource/n7gp-d28j.json',
        url: 'https://data.ct.gov/api/v3/views/n7gp-d28j/export.csv',
        holds: 'Business master: id, name, type, status, registration date, NAICS, office address. Its email column is '
          + 'never read',
        terms: { licence: PUBLIC_DOMAIN, read_on: '2026-12-02' },
      },
    },
    terms_verified: true,
    legal_check: false,
  },

  fl_sunbiz: {
    label: 'Florida Division of Corporations',
    kind: 'registration',
    publisher: 'Florida Department of State, Division of Corporations',
    wave: 2,
    cadence: 'quarterly',
    national: false,
    state: 'FL',
    fetch: 'manual',
    files: {
      quarterly_corporate: {
        page: 'https://dos.fl.gov/sunbiz/other-services/data-downloads/',
        holds: 'The quarterly corporate data file (fixed-width, every active entity). Served only over the '
          + 'Division\'s public SFTP login, so an operator downloads it and the CLI reads it with --file',
        terms: {
          licence: NO_LABEL,
          read_on: '2026-12-02',
          note: 'The page offers the downloads free "for informational purposes", "as is".',
        },
      },
    },
    terms_verified: false,
    legal_check: true,
  },

  wa_doh_health: {
    label: 'Washington Department of Health',
    kind: 'health_credential',
    publisher: 'Washington State Department of Health',
    wave: 2,
    cadence: 'monthly',
    national: false,
    state: 'WA',
    fetch: 'download',
    files: {
      credentials: {
        dataset: 'data.wa.gov/qxh8-f4bd',
        page: 'https://data.wa.gov/d/qxh8-f4bd',
        api: 'https://data.wa.gov/resource/qxh8-f4bd.json',
        url: 'https://data.wa.gov/api/v3/views/qxh8-f4bd/export.csv',
        holds: 'Every health care credential: number, type, status, issue and expiry dates, the holder\'s name. All '
          + 'are people, so every row is individual (found only by its credential number)',
        terms: { licence: PUBLIC_DOMAIN, read_on: '2026-12-02' },
      },
    },
    terms_verified: true,
    legal_check: false,
  },

  wa_del_childcare: {
    label: 'Washington DCYF',
    kind: 'childcare_licence',
    publisher: 'Washington State Department of Children, Youth, and Families (formerly DEL)',
    wave: 2,
    cadence: 'monthly',
    national: false,
    state: 'WA',
    fetch: 'download',
    files: {
      providers: {
        dataset: 'data.wa.gov/was8-3ni8',
        page: 'https://data.wa.gov/d/was8-3ni8',
        url: 'https://data.wa.gov/api/v3/views/was8-3ni8/export.csv',
        holds: 'Licensed childcare centers and school-age programs: provider and DBA name, licence type, status, '
          + 'dates, capacity, address. Contact person goes to private_people; contact email is never read',
        terms: { licence: NO_LABEL, read_on: '2026-12-02' },
      },
    },
    terms_verified: false,
    legal_check: true,
  },

  wa_lcb_liquor: {
    label: 'Washington LCB',
    kind: 'liquor_licence',
    publisher: 'Washington State Liquor and Cannabis Board',
    wave: 2,
    cadence: 'monthly',
    national: false,
    state: 'WA',
    fetch: 'download',
    files: {
      liquor: {
        dataset: 'data.wa.gov/9dee-kzm5',
        page: 'https://data.wa.gov/d/9dee-kzm5',
        url: 'https://data.wa.gov/api/v3/views/9dee-kzm5/export.csv',
        holds: 'Liquor licences up for renewal, as sent to local authorities: licence, UBI, trade name, address, '
          + 'phone, privileges, renewal date. Applicant and signee names go to private_people. A rolling monthly list, '
          + 'not every licensee (LCB publishes no full list as open data; lcb.wa.gov lists read 2026-12-02), so the '
          + 'loader never marks its rows gone',
        terms: { licence: PUBLIC_DOMAIN, read_on: '2026-12-02' },
      },
      cannabis: {
        dataset: 'data.wa.gov/brpd-b6zd',
        page: 'https://data.wa.gov/d/brpd-b6zd',
        url: 'https://data.wa.gov/api/v3/views/brpd-b6zd/export.csv',
        holds: 'Cannabis licences up for renewal, the same columns',
        terms: { licence: PUBLIC_DOMAIN, read_on: '2026-12-02' },
      },
    },
    terms_verified: true,
    legal_check: false,
  },
};

/** Registries left out on purpose. */
const SKIPPED = [
  { name: 'Indiana Secretary of State business bulk data', reason: 'Paid: about $9,500 for the bulk file (plan, Layer B)' },
  { name: 'Washington Secretary of State corporations', reason: 'No bulk file is published (07-data-design §11); '
    + 'the L&I and LCB files carry the UBI where it matters' },
  { name: 'Other paid state bulk registries', reason: 'Skipped by the plan ("paid bulk registries are skipped"); '
    + 'each needs the founder\'s approval to buy' },
];

/**
 * What the founder's legal check before production covers (plan §8), for the sources listed here. The four whose pages
 * show no licence at all (or_sos, ny_dos, wa_del_childcare, fl_sunbiz) stay `terms_verified: false` until that check
 * flips them: the nightly job refuses them. The L&I bond file is loaded meanwhile, as 07-data-design §2.1 decided.
 */
const LEGAL_CHECK = [
  { source: 'wa_lni_contractor', file: 'bond', why: 'data.wa.gov shows no licence label on bzff-4fmt; treated like its public-domain sister files' },
  { source: 'or_sos', file: 'active', why: 'data.oregon.gov shows no licence label on tckn-sxa6' },
  { source: 'ny_dos', file: 'active', why: 'data.ny.gov shows no licence label on n9v6-gdp6' },
  { source: 'wa_del_childcare', file: 'providers', why: 'data.wa.gov shows no licence label on was8-3ni8' },
  { source: 'fl_sunbiz', file: 'quarterly_corporate', why: 'Offered "for informational purposes" only, through a public SFTP login' },
];

const env = (key) => String(process.env[key] || '').trim();

function getSource(key) {
  return Object.prototype.hasOwnProperty.call(SOURCES, key) ? { key, ...SOURCES[key] } : null;
}

/** Why a source may not be loaded, or null when it may. */
function refusal(key) {
  const source = getSource(key);
  if (!source) return 'unknown source';
  if (source.terms_verified !== true) return 'terms not verified';
  const unread = Object.entries(source.files).filter(([, file]) => !file.terms || !file.terms.read_on).map(([name]) => name);
  if (unread.length) return `terms not read for ${unread.join(', ')}`;
  return null;
}

/**
 * The sources this server's nightly job loads (PUBLIC_RECORDS_LOAD): each one allowed by its terms, fetched by the job
 * itself, and in scope (a state's own registry only while its state is in PUBLIC_RECORDS_STATES).
 */
function scheduledSources() {
  const value = env('PUBLIC_RECORDS_LOAD').toLowerCase();
  if (!value || value === 'off' || value === 'false' || value === '0') return [];
  const keys = value === 'all' || value === 'on' ? Object.keys(SOURCES) : value.split(',').map((key) => key.trim()).filter(Boolean);
  return keys.filter((key) => getSource(key) && !refusal(key) && SOURCES[key].fetch === 'download' && scopeFor(key).inScope);
}

function parseStates(value) {
  const text = String(value || '').trim().toUpperCase();
  if (!text) return null;
  if (text === 'ALL') return 'ALL';
  const states = text.split(',').map((state) => state.trim()).filter((state) => /^[A-Z]{2}$/.test(state));
  return states.length ? states : null;
}

/**
 * What a source keeps on this server: { states, inScope, activeOnly, types }.
 *   states   the states kept: a national file keeps those in scope (the launch states, WA and OR, unless set); a state's
 *            own registry keeps its state
 *   inScope  false for a state's own registry whose state is not in scope (NY, CO, CT, FL by default)
 *   activeOnly, types  as PUBLIC_RECORDS_ACTIVE_ONLY and PUBLIC_RECORDS_NPPES_TYPES say
 * `override` (the CLI's flags: states, activeOnly, types) wins over the environment.
 */
function scopeFor(key, override = {}) {
  const source = getSource(key);
  if (!source) return null;
  const states = parseStates(override.states)
    || parseStates(env(`PUBLIC_RECORDS_${key.toUpperCase()}_STATES`))
    || (source.default_states ? parseStates(source.default_states) : null)
    || parseStates(env('PUBLIC_RECORDS_STATES'))
    || LAUNCH_STATES;
  const typesText = String(override.types || env('PUBLIC_RECORDS_NPPES_TYPES') || 'organization,individual').toLowerCase();
  const types = ['organization', 'individual'].filter((type) => typesText.includes(type));
  const activeOnly = override.activeOnly !== undefined ? Boolean(override.activeOnly) : env('PUBLIC_RECORDS_ACTIVE_ONLY') !== '0';
  const kept = source.national ? states : [source.state];
  return {
    states: kept,
    inScope: source.national || states === 'ALL' || states.includes(source.state),
    activeOnly,
    types: types.length ? types : ['organization', 'individual'],
  };
}

module.exports = {
  SOURCES,
  SKIPPED,
  LEGAL_CHECK,
  LAUNCH_STATES,
  getSource,
  refusal,
  scheduledSources,
  scopeFor,
};
