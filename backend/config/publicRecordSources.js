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
// A registry this many days past its due date is treated as stopped by the loader.
const STOPPED_AFTER_DAYS = 3;

// The licence labels as each page shows them, so the manifest says exactly what was read.
const PDDL = 'Open Data Commons Public Domain Dedication and License (PDDL) 1.0';
const CC0 = 'Creative Commons 1.0 Universal (Public Domain Dedication)';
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
 *   publishable_pin the permits that may put a storefront nobody has claimed on the map (Business Catalog v2, Step 5):
 *                  what has to show the address is a place of business when the address registry doesn't say, then the
 *                  publisher's own type of permit and what such a place is. A source without it, and a type not listed,
 *                  never make a pin, and every pin also passes the checks in scripts/business-catalog/lib/storefronts.cjs:
 *                    permit     the permit itself: a brick-and-mortar bank branch
 *                    one_nearby a storefront at the address or next to it (kinds that are always a shop to walk into)
 *                    nearby     a storefront at the address, or two next to it
 *                    same_address  other storefronts at the address (licences some people hold at home)
 *                    land_use   nothing: only land the registry has on record as commercial will do
 */
const PIN_PROOFS = ['permit', 'one_nearby', 'nearby', 'same_address', 'land_use'];

/**
 * The founder's legal sign-off on map pins for unclaimed commercial storefronts from public permits, and on the two
 * permit feeds with no licence label (clark_food, or_olcc_liquor), given in the build request of 2026-12-21. Without it
 * no permit makes a pin. On 2026-12-28 the founder asked for the lists added on 2026-12-27 to make pins by the same rules.
 */
const PIN_SIGN_OFF = { by: 'founder', signed_on: '2026-12-21' };

/**
 * The founder's legal sign-off on free state and municipal public-record feeds without an explicit open-data licence
 * label (or_sos, ny_dos, fl_sunbiz, wa_del_childcare, plus Wave 2D free state/municipal portals), given on 2026-12-27.
 */
const REGISTRY_SIGN_OFF = { by: 'founder', signed_on: '2026-12-27' };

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
        terms: {
          licence: NO_LABEL,
          read_on: '2026-12-02',
          note: "State of Oregon open-data public corporate registry, no licence label. Covered by the founder's sign-off of 2026-12-27 (REGISTRY_SIGN_OFF).",
        },
      },
    },
    terms_verified: Boolean(REGISTRY_SIGN_OFF.signed_on),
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
        terms: {
          licence: NO_LABEL,
          read_on: '2026-12-02',
          note: "State of New York open-data active corporations list, no licence label. Covered by the founder's sign-off of 2026-12-27 (REGISTRY_SIGN_OFF).",
        },
      },
    },
    terms_verified: Boolean(REGISTRY_SIGN_OFF.signed_on),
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
        holds: 'The quarterly corporate data file (fixed-width). Served only over the Division\'s public SFTP login: the '
          + 'monthly catalog fetches it when it holds that login (FL_SUNBIZ_SFTP_USER, FL_SUNBIZ_SFTP_PASSWORD); otherwise an '
          + 'operator downloads it and the CLI reads it with --file',
        terms: {
          licence: NO_LABEL,
          read_on: '2026-12-02',
          note: 'The page offers the downloads free "for informational purposes", "as is". Covered by the founder\'s sign-off of 2026-12-27 (REGISTRY_SIGN_OFF).',
        },
      },
    },
    terms_verified: Boolean(REGISTRY_SIGN_OFF.signed_on),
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
        terms: {
          licence: NO_LABEL,
          read_on: '2026-12-02',
          note: "State of Washington open-data childcare providers list, no licence label. Covered by the founder's sign-off of 2026-12-27 (REGISTRY_SIGN_OFF).",
        },
      },
    },
    terms_verified: Boolean(REGISTRY_SIGN_OFF.signed_on),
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
    // Kept off: wineries, breweries and distilleries (many are on a farm or at home), importers, wholesalers, caterers,
    // clubs, tobacco and cannabis licences.
    publishable_pin: {
      nearby: {
        'S/B/W Restaurant Lounge (+)': 'restaurant_or_bar',
        'S/B/W Restaurant Lounge (-)': 'restaurant_or_bar',
        'S/B/W Restaurant Service Bar': 'restaurant',
        'B/W Restaurant - Beer/Wine': 'restaurant',
        'B/W Restaurant - Beer': 'restaurant',
        'Tavern - Beer/Wine': 'bar',
        Nightclub: 'nightclub',
        'Snack Bar': 'snack_bar',
        'B/W Theater': 'movie_theater',
        Hotel: 'hotel',
        'Spirits Retailer': 'grocery_store',
        'Grocery Store - Beer/Wine': 'grocery_store',
        'Combo Grocery Off Premise S/B/W': 'grocery_store',
        'CLS Spirits Retailer': 'liquor_store',
        'SLS Spirits Retailer': 'liquor_store',
      },
      same_address: { 'B/W Specialty Shop': 'liquor_store' },
    },
  },

  // ── Wave 2B: Free explicitly Public Domain / CC0 / ODC PDDL state & municipal registries ────────────────────────────
  pa_dos: {
    label: 'Pennsylvania Dept. of State',
    kind: 'registration',
    publisher: 'Pennsylvania Department of State',
    wave: 2,
    cadence: 'monthly',
    national: false,
    state: 'PA',
    fetch: 'download',
    files: {
      active: {
        dataset: 'data.pa.gov/xvd7-5r2c',
        page: 'https://data.pa.gov/d/xvd7-5r2c',
        url: 'https://data.pa.gov/api/v3/views/xvd7-5r2c/export.csv',
        holds: 'Registered Pennsylvania businesses (~2.40M unique filings across 4.22M officer rows); officer names go to private_people only',
        terms: { licence: US_GOV, link: 'https://www.usa.gov/government-works', read_on: '2026-12-06' },
      },
    },
    terms_verified: true,
    legal_check: false,
  },

  pa_sales_tax: {
    label: 'Pennsylvania Dept. of Revenue',
    kind: 'registration',
    publisher: 'Pennsylvania Department of Revenue',
    wave: 2,
    cadence: 'monthly',
    national: false,
    state: 'PA',
    fetch: 'download',
    files: {
      active: {
        dataset: 'data.pa.gov/ugeq-ckxd',
        page: 'https://data.pa.gov/d/ugeq-ckxd',
        url: 'https://data.pa.gov/api/v3/views/ugeq-ckxd/export.csv',
        holds: 'Active PA Sales, Use & Hotel Occupancy Tax licenses (~338k retail/service storefronts & sole proprietors)',
        terms: { licence: US_GOV, link: 'https://www.usa.gov/government-works', read_on: '2026-12-06' },
      },
    },
    terms_verified: true,
    legal_check: false,
  },

  pa_childcare: {
    label: 'Pennsylvania DHS Child Care',
    kind: 'childcare_licence',
    publisher: 'Pennsylvania Department of Human Services',
    wave: 2,
    cadence: 'monthly',
    national: false,
    state: 'PA',
    fetch: 'download',
    files: {
      providers: {
        dataset: 'data.pa.gov/ajn5-kaxt',
        page: 'https://data.pa.gov/d/ajn5-kaxt',
        url: 'https://data.pa.gov/api/v3/views/ajn5-kaxt/export.csv',
        holds: 'Licensed PA childcare providers (~7.5k); responsible person names go to private_people; email column is never read',
        terms: { licence: US_GOV, link: 'https://www.usa.gov/government-works', read_on: '2026-12-06' },
      },
    },
    terms_verified: true,
    legal_check: false,
  },

  tx_franchise: {
    label: 'Texas Comptroller',
    kind: 'registration',
    publisher: 'Texas Comptroller of Public Accounts',
    wave: 2,
    cadence: 'monthly',
    national: false,
    state: 'TX',
    fetch: 'download',
    files: {
      active: {
        dataset: 'data.texas.gov/9cir-efmm',
        page: 'https://data.texas.gov/d/9cir-efmm',
        url: 'https://data.texas.gov/api/v3/views/9cir-efmm/export.csv',
        holds: 'Active Texas Franchise Taxpayers (~3.04M active entities with SOS file number, charter date, and NAICS)',
        terms: { licence: PUBLIC_DOMAIN, read_on: '2026-12-06' },
      },
    },
    terms_verified: true,
    legal_check: false,
  },

  tx_sales_tax: {
    label: 'Texas Sales Tax Permits',
    kind: 'registration',
    publisher: 'Texas Comptroller of Public Accounts',
    wave: 2,
    cadence: 'monthly',
    national: false,
    state: 'TX',
    fetch: 'download',
    files: {
      active: {
        dataset: 'data.texas.gov/jrea-zgmq',
        page: 'https://data.texas.gov/d/jrea-zgmq',
        url: 'https://data.texas.gov/api/v3/views/jrea-zgmq/export.csv',
        holds: 'Active Texas Sales Tax Permit Holders (~898k retail/service outlets incl. sole proprietors, DBA, street, and NAICS)',
        terms: { licence: PUBLIC_DOMAIN, read_on: '2026-12-06' },
      },
    },
    terms_verified: true,
    legal_check: false,
    // Retail, restaurant and salon industry codes (NAICS 2017, by their first digits). Kept off: selling online, by mail
    // or in person (454), "miscellaneous" stores (453998), food trucks and caterers (7223), and every service trade.
    publishable_pin: {
      land_use: {
        4411: 'car_dealer', 4413: 'auto_parts_store', 4421: 'furniture_store', 4422: 'home_goods_store', 4431: 'electronics_store',
        44413: 'hardware_store', 4441: 'building_supply_store', 4442: 'nursery_and_gardening_store',
        44512: 'convenience_store', 4451: 'grocery_store', 4452: 'specialty_food_store', 4453: 'liquor_store',
        44611: 'pharmacy', 44612: 'beauty_supply_store', 44613: 'eyewear_store', 4471: 'gas_station',
        4481: 'clothing_store', 4482: 'shoe_store', 4483: 'jewelry_store', 45111: 'sporting_goods_store', 45112: 'toy_store',
        45121: 'bookstore', 4522: 'department_store', 45311: 'flowers_and_gifts_store', 45321: 'office_supply_store',
        45322: 'gift_shop', 45331: 'second_hand_store', 45391: 'pet_store', 7224: 'bar', 722511: 'restaurant',
        722513: 'fast_food_restaurant', 722515: 'coffee_shop', 812111: 'barber', 812112: 'beauty_salon', 812113: 'nail_salon',
      },
    },
  },

  tx_childcare: {
    label: 'Texas HHSC Child Care',
    kind: 'childcare_licence',
    publisher: 'Texas Health and Human Services Commission',
    wave: 2,
    cadence: 'monthly',
    national: false,
    state: 'TX',
    fetch: 'download',
    files: {
      providers: {
        dataset: 'data.texas.gov/bc5r-88dy',
        page: 'https://data.texas.gov/d/bc5r-88dy',
        url: 'https://data.texas.gov/api/v3/views/bc5r-88dy/export.csv',
        holds: 'Active Texas licensed childcare & daycare operations (~14.9k); director names go to private_people; email is never read',
        terms: { licence: CC0, link: 'https://creativecommons.org/publicdomain/zero/1.0/', read_on: '2026-12-06' },
      },
    },
    terms_verified: true,
    legal_check: false,
  },

  la_businesses: {
    label: 'City of Los Angeles',
    kind: 'registration',
    publisher: 'City of Los Angeles Office of Finance',
    wave: 2,
    cadence: 'monthly',
    national: false,
    state: 'CA',
    fetch: 'download',
    files: {
      active: {
        dataset: 'data.lacity.org/6rrh-rzua',
        page: 'https://data.lacity.org/d/6rrh-rzua',
        url: 'https://data.lacity.org/api/v3/views/6rrh-rzua/export.csv',
        holds: 'Active Los Angeles registered businesses (~634k incl. sole proprietors, DBA, and NAICS)',
        terms: { licence: CC0, link: 'https://creativecommons.org/publicdomain/zero/1.0/', read_on: '2026-12-06' },
      },
    },
    terms_verified: true,
    legal_check: false,
  },

  sf_businesses: {
    label: 'San Francisco Treasurer & Tax Collector',
    kind: 'registration',
    publisher: 'City and County of San Francisco',
    wave: 2,
    cadence: 'monthly',
    national: false,
    state: 'CA',
    fetch: 'download',
    files: {
      active: {
        dataset: 'data.sfgov.org/g8m3-pdis',
        page: 'https://data.sfgov.org/d/g8m3-pdis',
        url: 'https://data.sfgov.org/api/v3/views/g8m3-pdis/export.csv',
        holds: 'Active San Francisco registered business locations (~129k open locations after filtering closed/ended)',
        terms: { licence: PDDL, link: 'http://opendatacommons.org/licenses/pddl/1.0/', read_on: '2026-12-06' },
      },
    },
    terms_verified: true,
    legal_check: false,
  },

  seattle_biz: {
    label: 'City of Seattle',
    kind: 'registration',
    publisher: 'City of Seattle Finance and Administrative Services',
    wave: 2,
    cadence: 'monthly',
    national: false,
    state: 'WA',
    fetch: 'download',
    files: {
      active: {
        dataset: 'cos-data.seattle.gov/wnbq-64tb',
        page: 'https://cos-data.seattle.gov/d/wnbq-64tb',
        url: 'https://cos-data.seattle.gov/api/v3/views/wnbq-64tb/export.csv',
        holds: 'Active Seattle Business License Tax Certificates (~86k with trade name, WA UBI, NAICS, and phone)',
        terms: { licence: PUBLIC_DOMAIN, read_on: '2026-12-06' },
      },
    },
    terms_verified: true,
    legal_check: false,
  },

  de_biz: {
    label: 'Delaware Division of Revenue',
    kind: 'registration',
    publisher: 'State of Delaware Division of Revenue',
    wave: 2,
    cadence: 'monthly',
    national: false,
    state: 'DE',
    fetch: 'download',
    files: {
      active: {
        dataset: 'data.delaware.gov/5zy2-grhr',
        page: 'https://data.delaware.gov/d/5zy2-grhr',
        url: 'https://data.delaware.gov/api/v3/views/5zy2-grhr/export.csv',
        holds: 'Active Delaware statewide business licenses (~75k incl. sole proprietors, trade names, and business activity)',
        terms: { licence: PUBLIC_DOMAIN, read_on: '2026-12-06' },
      },
    },
    terms_verified: true,
    legal_check: false,
  },

  de_prof: {
    label: 'Delaware Professional Regulation',
    kind: 'contractor_licence',
    publisher: 'State of Delaware Division of Professional Regulation',
    wave: 2,
    cadence: 'monthly',
    national: false,
    state: 'DE',
    fetch: 'download',
    files: {
      active: {
        dataset: 'data.delaware.gov/pjnv-eaih',
        page: 'https://data.delaware.gov/d/pjnv-eaih',
        url: 'https://data.delaware.gov/api/v3/views/pjnv-eaih/export.csv',
        holds: 'Active Delaware professional and occupational licenses (~118k; individual licensees are findable by number only)',
        terms: { licence: PUBLIC_DOMAIN, read_on: '2026-12-06' },
      },
    },
    terms_verified: true,
    legal_check: false,
  },

  de_childcare: {
    label: 'Delaware Child Care Licensing',
    kind: 'childcare_licence',
    publisher: 'State of Delaware Office of Child Care Licensing',
    wave: 2,
    cadence: 'monthly',
    national: false,
    state: 'DE',
    fetch: 'download',
    files: {
      providers: {
        dataset: 'data.delaware.gov/iuzd-3dbt',
        page: 'https://data.delaware.gov/d/iuzd-3dbt',
        url: 'https://data.delaware.gov/api/v3/views/iuzd-3dbt/export.csv',
        holds: 'Licensed Delaware childcare providers and facilities (~1.2k)',
        terms: { licence: PUBLIC_DOMAIN, read_on: '2026-12-06' },
      },
    },
    terms_verified: true,
    legal_check: false,
  },

  co_tradenames: {
    label: 'Colorado Trade Names',
    kind: 'registration',
    publisher: 'Colorado Department of State',
    wave: 2,
    cadence: 'monthly',
    national: false,
    state: 'CO',
    fetch: 'download',
    files: {
      active: {
        dataset: 'data.colorado.gov/u7sb-g482',
        page: 'https://data.colorado.gov/d/u7sb-g482',
        url: 'https://data.colorado.gov/api/v3/views/u7sb-g482/export.csv',
        holds: 'Active Colorado registered trade names / DBAs (~264k incl. sole proprietors); registrant person names go to private_people',
        terms: { licence: PUBLIC_DOMAIN, read_on: '2026-12-06' },
      },
    },
    terms_verified: true,
    legal_check: false,
  },

  co_dora: {
    label: 'Colorado DORA Licensing',
    kind: 'contractor_licence',
    publisher: 'Colorado Department of Regulatory Agencies',
    wave: 2,
    cadence: 'monthly',
    national: false,
    state: 'CO',
    fetch: 'download',
    files: {
      active: {
        dataset: 'data.colorado.gov/7s5z-vewr',
        page: 'https://data.colorado.gov/d/7s5z-vewr',
        url: 'https://data.colorado.gov/api/v3/views/7s5z-vewr/export.csv',
        holds: 'Active Colorado professional and occupational licenses (~611k; individuals without an entity name are findable by number only)',
        terms: { licence: PUBLIC_DOMAIN, read_on: '2026-12-06' },
      },
    },
    terms_verified: true,
    legal_check: false,
  },

  co_childcare: {
    label: 'Colorado Child Care',
    kind: 'childcare_licence',
    publisher: 'Colorado Department of Early Childhood',
    wave: 2,
    cadence: 'monthly',
    national: false,
    state: 'CO',
    fetch: 'download',
    files: {
      providers: {
        dataset: 'data.colorado.gov/a9rr-k8mu',
        page: 'https://data.colorado.gov/d/a9rr-k8mu',
        url: 'https://data.colorado.gov/api/v3/views/a9rr-k8mu/export.csv',
        holds: 'Licensed Colorado child care facilities (~4.5k)',
        terms: { licence: PDDL, link: 'http://opendatacommons.org/licenses/pddl/1.0/', read_on: '2026-12-06' },
      },
    },
    terms_verified: true,
    legal_check: false,
  },

  denver_biz: {
    label: 'City of Denver',
    kind: 'registration',
    publisher: 'City and County of Denver',
    wave: 2,
    cadence: 'monthly',
    national: false,
    state: 'CO',
    fetch: 'download',
    files: {
      active: {
        dataset: 'data.colorado.gov/s9wt-dsfz',
        page: 'https://data.colorado.gov/d/s9wt-dsfz',
        url: 'https://data.colorado.gov/api/v3/views/s9wt-dsfz/export.csv',
        holds: 'Active Denver business licenses (~56.6k)',
        terms: { licence: PUBLIC_DOMAIN, read_on: '2026-12-06' },
      },
    },
    terms_verified: true,
    legal_check: false,
  },

  ct_dcp: {
    label: 'Connecticut DCP Licensing',
    kind: 'contractor_licence',
    publisher: 'Connecticut Department of Consumer Protection',
    wave: 2,
    cadence: 'monthly',
    national: false,
    state: 'CT',
    fetch: 'download',
    files: {
      active: {
        dataset: 'data.ct.gov/ngch-56tr',
        page: 'https://data.ct.gov/d/ngch-56tr',
        url: 'https://data.ct.gov/api/v3/views/ngch-56tr/export.csv',
        holds: 'Active Connecticut state licenses and credentials (~200k businesses + ~569k individual credentials; excludes liquor brand rows)',
        terms: { licence: PUBLIC_DOMAIN, read_on: '2026-12-06' },
      },
    },
    terms_verified: true,
    legal_check: false,
  },

  or_bcd: {
    label: 'Oregon Building Codes Division',
    kind: 'contractor_licence',
    publisher: 'Oregon Building Codes Division',
    wave: 2,
    cadence: 'monthly',
    national: false,
    state: 'OR',
    fetch: 'download',
    files: {
      active: {
        dataset: 'data.oregon.gov/vhbr-cuaq',
        page: 'https://data.oregon.gov/d/vhbr-cuaq',
        url: 'https://data.oregon.gov/api/v3/views/vhbr-cuaq/export.csv',
        holds: 'Active Oregon electrical, plumbing, boiler, and trade licenses (~47k; individual licensees without a business DBA are findable by number only)',
        terms: { licence: PUBLIC_DOMAIN, read_on: '2026-12-06' },
      },
    },
    terms_verified: true,
    legal_check: false,
  },

  wa_cpa: {
    label: 'Washington Board of Accountancy',
    kind: 'contractor_licence',
    publisher: 'Washington State Board of Accountancy',
    wave: 2,
    cadence: 'monthly',
    national: false,
    state: 'WA',
    fetch: 'download',
    files: {
      active: {
        dataset: 'data.wa.gov/6du3-3h9e',
        page: 'https://data.wa.gov/d/6du3-3h9e',
        url: 'https://data.wa.gov/api/v3/views/6du3-3h9e/export.csv',
        holds: 'Active Washington Certified Public Accountants (~26.5k individual credentials, findable by licence number only)',
        terms: { licence: PUBLIC_DOMAIN, read_on: '2026-12-06' },
      },
    },
    terms_verified: true,
    legal_check: false,
  },

  kcmo_biz: {
    label: 'City of Kansas City',
    kind: 'registration',
    publisher: 'City of Kansas City, Missouri',
    wave: 2,
    cadence: 'monthly',
    national: false,
    state: 'MO',
    fetch: 'download',
    files: {
      active: {
        dataset: 'data.kcmo.org/pnm4-68wg',
        page: 'https://data.kcmo.org/d/pnm4-68wg',
        url: 'https://data.kcmo.org/api/v3/views/pnm4-68wg/export.csv',
        holds: 'Kansas City, MO business license holders (~28k)',
        terms: { licence: PUBLIC_DOMAIN, read_on: '2026-12-06' },
      },
    },
    terms_verified: true,
    legal_check: false,
  },

  brla_biz: {
    label: 'East Baton Rouge Parish',
    kind: 'registration',
    publisher: 'City of Baton Rouge / Parish of East Baton Rouge',
    wave: 2,
    cadence: 'monthly',
    national: false,
    state: 'LA',
    fetch: 'download',
    files: {
      active: {
        dataset: 'data.brla.gov/xw6s-bcqm',
        page: 'https://data.brla.gov/d/xw6s-bcqm',
        url: 'https://data.brla.gov/api/v3/views/xw6s-bcqm/export.csv',
        holds: 'Open registered businesses in East Baton Rouge Parish (~37.5k); contact person goes to private_people; home-based flag honored',
        terms: { licence: PUBLIC_DOMAIN, read_on: '2026-12-06' },
      },
    },
    terms_verified: true,
    legal_check: false,
  },

  dc_bbl: {
    label: 'DC Dept. of Licensing',
    kind: 'registration',
    publisher: 'District of Columbia Department of Licensing and Consumer Protection',
    wave: 2,
    cadence: 'monthly',
    national: false,
    state: 'DC',
    fetch: 'download',
    files: {
      active: {
        dataset: 'opendata.dc.gov/basic-business-licenses',
        page: 'https://opendata.dc.gov/pages/terms-of-use',
        url: 'https://maps2.dcgis.dc.gov/dcgis/rest/services/FEEDS/DCRA/MapServer/0/query',
        holds: 'Active commercial DC Basic Business Licenses (~43.6k, excluding single/two-family residential rentals; owner/agent names are never fetched)',
        terms: { licence: CC0, link: 'https://creativecommons.org/publicdomain/zero/1.0/', read_on: '2026-12-06' },
      },
    },
    terms_verified: true,
    legal_check: false,
  },

  // ── Wave 2C & Wave 3: Nationwide U.S. Federal Public Domain (17 U.S.C. § 105) + verified PD/CC0/PDDL food & local ──
  fdic_banks: {
    label: 'FDIC BankFind',
    kind: 'registration',
    publisher: 'Federal Deposit Insurance Corporation',
    wave: 2,
    cadence: 'monthly',
    national: true,
    fetch: 'download',
    files: {
      institutions: {
        page: 'https://banks.data.fdic.gov/docs/',
        url: 'https://banks.data.fdic.gov/api/institutions',
        holds: 'Active FDIC-insured banks and savings institutions (~4.2k main offices with CERT, address, website, established date)',
        terms: { licence: FEDERAL_WORK, read_on: '2026-12-06' },
      },
      locations: {
        page: 'https://banks.data.fdic.gov/docs/',
        url: 'https://banks.data.fdic.gov/api/locations',
        holds: 'Active FDIC-insured bank branches nationwide (~74k branches)',
        terms: { licence: FEDERAL_WORK, read_on: '2026-12-06' },
      },
    },
    terms_verified: true,
    legal_check: false,
    // Its service types: 11 full service, brick and mortar; 12 full service in a store; 23 drive-through or detached.
    // Kept off: loan, trust and administrative offices, home and mobile banking, messengers.
    publishable_pin: { permit: { 11: 'bank', 12: 'bank', 23: 'bank' } },
  },

  ncua_cu: {
    label: 'NCUA Credit Unions',
    kind: 'registration',
    publisher: 'National Credit Union Administration',
    wave: 2,
    cadence: 'quarterly',
    national: true,
    fetch: 'download',
    files: {
      call_report: {
        page: 'https://ncua.gov/analysis/credit-union-corporate-call-report-data/quarterly-data',
        holds: 'Active federally insured credit unions (~4.3k) and branches (~22.8k) with street address and phone',
        terms: { licence: FEDERAL_WORK, read_on: '2026-12-06' },
      },
    },
    terms_verified: true,
    legal_check: false,
    // A credit union's main office can be an employer's back room, a church or a home.
    publishable_pin: { nearby: { 'Branch Office': 'credit_union' }, land_use: { 'Corporate Office': 'credit_union' } },
  },

  usda_snap: {
    label: 'USDA SNAP Retailers',
    kind: 'registration',
    publisher: 'U.S. Department of Agriculture, Food and Nutrition Service',
    wave: 2,
    cadence: 'monthly',
    national: true,
    fetch: 'download',
    files: {
      retailers: {
        page: 'https://www.fns.usda.gov/snap/retailer-locator',
        url: 'https://services1.arcgis.com/RLQu0rK7h4kbsBq5/arcgis/rest/services/snap_retailer_location_data/FeatureServer/0/query',
        holds: 'Active SNAP-authorized grocery stores, markets, and convenience stores nationwide (~247k locations)',
        terms: { licence: FEDERAL_WORK, read_on: '2026-12-06' },
      },
    },
    terms_verified: true,
    legal_check: false,
    // Kept off: farmers' markets and farm stands, delivery routes, meal services.
    publishable_pin: {
      one_nearby: { Supermarket: 'supermarket', 'Super Store': 'supermarket', 'Convenience Store': 'convenience_store' },
      nearby: { 'Grocery Store': 'grocery_store' },
      same_address: { 'Specialty Store': 'specialty_food_store', Other: 'store' },
    },
  },

  sec_adv: {
    label: 'SEC Investment Advisers',
    kind: 'registration',
    publisher: 'U.S. Securities and Exchange Commission (IAPD)',
    wave: 2,
    cadence: 'monthly',
    national: true,
    fetch: 'download',
    files: {
      sec_firms: {
        page: 'https://adviserinfo.sec.gov/compilation',
        holds: 'SEC-registered investment adviser firms (Form ADV compilation XML feed)',
        terms: { licence: FEDERAL_WORK, read_on: '2026-12-06' },
      },
      state_firms: {
        page: 'https://adviserinfo.sec.gov/compilation',
        holds: 'State-registered investment adviser firms (Form ADV compilation XML feed)',
        terms: { licence: FEDERAL_WORK, read_on: '2026-12-06' },
      },
    },
    terms_verified: true,
    legal_check: false,
  },

  usda_fsis: {
    label: 'USDA FSIS',
    kind: 'registration',
    publisher: 'U.S. Department of Agriculture, Food Safety and Inspection Service',
    wave: 2,
    cadence: 'monthly',
    national: true,
    fetch: 'download',
    files: {
      directory: {
        page: 'https://www.fsis.usda.gov/inspection/establishments/meat-poultry-and-egg-product-inspection-directory',
        url: 'https://www.fsis.usda.gov/sites/default/files/media_file/documents/MPI_Directory_by_Establishment_Name.csv',
        holds: 'Active USDA-inspected commercial meat, poultry, and egg establishments nationwide (~7.3k)',
        terms: { licence: FEDERAL_WORK, read_on: '2026-12-06' },
      },
    },
    terms_verified: true,
    legal_check: false,
  },

  cms_providers: {
    label: 'CMS Care Compare',
    kind: 'health_credential',
    publisher: 'Centers for Medicare & Medicaid Services',
    wave: 2,
    cadence: 'monthly',
    national: true,
    fetch: 'download',
    files: {
      hospitals: {
        page: 'https://data.cms.gov/provider-data/dataset/xubh-q36u',
        url: 'https://data.cms.gov/provider-data/api/1/datastore/query/xubh-q36u/0/download?format=csv',
        holds: 'Medicare-certified hospitals',
        terms: { licence: FEDERAL_WORK, read_on: '2026-12-06' },
      },
      nursing_homes: {
        page: 'https://data.cms.gov/provider-data/dataset/4pq5-n9py',
        url: 'https://data.cms.gov/provider-data/api/1/datastore/query/4pq5-n9py/0/download?format=csv',
        holds: 'Medicare-certified nursing homes',
        terms: { licence: FEDERAL_WORK, read_on: '2026-12-06' },
      },
      home_health: {
        page: 'https://data.cms.gov/provider-data/dataset/6jpm-sxkc',
        url: 'https://data.cms.gov/provider-data/api/1/datastore/query/6jpm-sxkc/0/download?format=csv',
        holds: 'Medicare-certified home health agencies',
        terms: { licence: FEDERAL_WORK, read_on: '2026-12-06' },
      },
      hospice: {
        page: 'https://data.cms.gov/provider-data/dataset/yc9t-dgbk',
        url: 'https://data.cms.gov/provider-data/api/1/datastore/query/yc9t-dgbk/0/download?format=csv',
        holds: 'Medicare-certified hospice providers',
        terms: { licence: FEDERAL_WORK, read_on: '2026-12-06' },
      },
      dialysis: {
        page: 'https://data.cms.gov/provider-data/dataset/23ew-n7w9',
        url: 'https://data.cms.gov/provider-data/api/1/datastore/query/23ew-n7w9/0/download?format=csv',
        holds: 'Medicare-certified dialysis facilities',
        terms: { licence: FEDERAL_WORK, read_on: '2026-12-06' },
      },
    },
    terms_verified: true,
    legal_check: false,
  },

  cms_clia: {
    label: 'CMS CLIA Labs',
    kind: 'health_credential',
    publisher: 'Centers for Medicare & Medicaid Services',
    wave: 2,
    cadence: 'quarterly',
    national: true,
    fetch: 'download',
    files: {
      pos: {
        page: 'https://data.cms.gov/provider-characteristics/hospitals-and-other-facilities/provider-of-services-file-clinical-laboratories',
        holds: 'Active CLIA-certified clinical laboratories, clinics, pharmacies, and urgent care testing sites nationwide (~299k)',
        terms: { licence: FEDERAL_WORK, read_on: '2026-12-06' },
      },
    },
    terms_verified: true,
    legal_check: false,
  },

  cms_pos: {
    label: 'CMS Provider of Services',
    kind: 'health_credential',
    publisher: 'Centers for Medicare & Medicaid Services',
    wave: 2,
    cadence: 'quarterly',
    national: true,
    fetch: 'download',
    files: {
      pos: {
        page: 'https://data.cms.gov/provider-characteristics/hospitals-and-other-facilities/provider-of-services-file-internet-quality-improvement-and-evaluation-system',
        holds: 'Active Medicare and Medicaid certified healthcare facilities nationwide (hospitals, SNFs, home health, hospices, ASCs, FQHCs, rural health clinics; ~75k)',
        terms: { licence: FEDERAL_WORK, read_on: '2026-12-06' },
      },
    },
    terms_verified: true,
    legal_check: false,
  },

  king_health: {
    label: 'King County Food Safety',
    kind: 'registration',
    publisher: 'Public Health — Seattle & King County',
    wave: 2,
    cadence: 'monthly',
    national: false,
    state: 'WA',
    fetch: 'download',
    files: {
      inspections: {
        dataset: 'data.kingcounty.gov/r878-4sxa',
        page: 'https://data.kingcounty.gov/d/r878-4sxa',
        url: 'https://data.kingcounty.gov/api/v3/views/r878-4sxa/export.csv',
        holds: 'Active King County food establishments inspected within the past 3 years (~12.5k, deduplicated to latest inspection)',
        terms: { licence: PUBLIC_DOMAIN, read_on: '2026-12-06' },
      },
    },
    terms_verified: true,
    legal_check: false,
    // Kept off: school lunches, nonprofit kitchens, caterers, food trucks, commissaries, bed and breakfasts.
    publishable_pin: {
      nearby: {
        'General Food Services': 'food_and_drink', 'General Food Service': 'food_and_drink',
        'Limited Food Services': 'food_and_drink', 'Limited Food Service': 'food_and_drink',
        'Grocery Store': 'grocery_store', 'Meat/Fish Market': 'butcher_shop', Bakery: 'bakery',
      },
    },
  },

  clark_food: {
    label: 'Clark County Public Health',
    kind: 'registration',
    publisher: 'Clark County Public Health, Washington',
    wave: 2,
    cadence: 'monthly',
    national: false,
    state: 'WA',
    fetch: 'download',
    files: {
      sites: {
        dataset: 'gis.clark.wa.gov MapCatalog/PublicHealth, layer 0',
        page: 'https://gis.clark.wa.gov/arcgisfed2/rest/services/MapCatalog/PublicHealth/MapServer/0',
        url: 'https://gis.clark.wa.gov/arcgisfed2/rest/services/MapCatalog/PublicHealth/MapServer/0/query',
        holds: 'Permitted food establishments in Clark County, WA (~1.6k) with name, address, risk class and point. The '
          + "county employee's name on each row is never asked for",
        terms: {
          licence: NO_LABEL,
          link: 'https://gis.clark.wa.gov/arcgisfed2/rest/services/MapCatalog/PublicHealth/MapServer/0/iteminfo',
          read_on: '2026-12-21',
          note: "The county disclaims accuracy and sets no condition on use. Covered by the founder's sign-off of "
            + '2026-12-21 (PIN_SIGN_OFF).',
        },
      },
    },
    terms_verified: true,
    legal_check: true,
    // Its class is free text ("High", "Low Bakery", "Base"); the reader sorts it into these. Kept off: public kitchens,
    // caterers, seasonal stands and the kitchens food trucks work from.
    publishable_pin: {
      nearby: {
        'Food service': 'food_and_drink', Deli: 'food_and_drink', Grocery: 'grocery_store', Bakery: 'bakery',
        'Meat market': 'butcher_shop', Espresso: 'coffee_shop',
      },
    },
  },

  or_olcc_liquor: {
    label: 'Oregon Liquor and Cannabis Commission',
    kind: 'liquor_licence',
    publisher: 'Oregon Liquor and Cannabis Commission',
    wave: 2,
    cadence: 'monthly',
    national: false,
    state: 'OR',
    fetch: 'download',
    files: {
      licences: {
        dataset: 'data.oregon.gov/srxe-qkm2',
        page: 'https://data.oregon.gov/d/srxe-qkm2',
        url: 'https://data.oregon.gov/api/v3/views/srxe-qkm2/export.csv',
        holds: 'Oregon liquor licences with trade name, type, dates and premises address (~20k current). The licensee, who '
          + 'may be a person, goes to private_people',
        terms: {
          licence: NO_LABEL,
          read_on: '2026-12-21',
          note: "The State of Oregon's own open data portal, no licence label. Covered by the founder's sign-off of "
            + '2026-12-21 (PIN_SIGN_OFF).',
        },
      },
    },
    terms_verified: true,
    legal_check: true,
    // Kept off: private clubs, caterers, passenger carriers, event and public venues, producers without a tasting room,
    // warehouses, shippers and wholesalers.
    publishable_pin: {
      nearby: {
        'FULL ON-PREMISES SALES - COMMERCIAL': 'restaurant_or_bar',
        'LIMITED ON-PREMISES SALES': 'restaurant_or_bar',
        'BREWERY PUBLIC HOUSE': 'brewpub',
        'BREWERY PUBLIC HOUSE ADDITIONAL LOCATION': 'brewpub',
      },
      same_address: { 'OFF-PREMISES SALES': 'store' },
      land_use: {
        'WINERY - CONSUMPTION': 'winery',
        'WINERY - CONSUMPTION ADDITIONAL LOCATION': 'winery',
        'BREWERY - CONSUMPTION': 'brewery',
        'BREWERY - CONSUMPTION ADDITIONAL LOCATION': 'brewery',
      },
    },
  },

  nola_biz: {
    label: 'City of New Orleans',
    kind: 'registration',
    publisher: 'City of New Orleans Bureau of Revenue',
    wave: 2,
    cadence: 'monthly',
    national: false,
    state: 'LA',
    fetch: 'download',
    files: {
      active: {
        dataset: 'data.nola.gov/iqay-p646',
        page: 'https://data.nola.gov/d/iqay-p646',
        url: 'https://data.nola.gov/api/v3/views/iqay-p646/export.csv',
        holds: 'Active New Orleans occupational business licenses (~17k); owner names go to private_people only',
        terms: { licence: CC0, link: 'https://creativecommons.org/publicdomain/zero/1.0/', read_on: '2026-12-06' },
      },
    },
    terms_verified: true,
    legal_check: false,
  },

  co_liquor: {
    label: 'Colorado Liquor Enforcement',
    kind: 'liquor_licence',
    publisher: 'Colorado Department of Revenue',
    wave: 2,
    cadence: 'monthly',
    national: false,
    state: 'CO',
    fetch: 'download',
    files: {
      active: {
        dataset: 'data.colorado.gov/ier5-5ms2',
        page: 'https://data.colorado.gov/d/ier5-5ms2',
        url: 'https://data.colorado.gov/api/v3/views/ier5-5ms2/export.csv',
        holds: 'Active Colorado liquor licenses (~20.5k)',
        terms: { licence: PUBLIC_DOMAIN, read_on: '2026-12-06' },
      },
    },
    terms_verified: true,
    legal_check: false,
    // The city's licences and the county's, without the word. Kept off: clubs, manufacturers, wholesalers, importers,
    // direct shippers, and the delivery, storage and event permits a licensee holds beside its licence.
    publishable_pin: {
      nearby: {
        'Hotel & Restaurant': 'restaurant_or_bar', 'Hotel & Restaurant / Optional': 'restaurant_or_bar', 'Beer & Wine': 'restaurant_or_bar',
        Tavern: 'bar', 'Retail Gaming Tavern': 'bar', 'Brew Pub': 'brewpub', 'Distillery Pub': 'bar', "Vintner's Restaurant": 'restaurant',
        'Liquor Licensed Drug Store': 'pharmacy', 'Fermented Malt Beverage and Wine': 'convenience_store',
      },
      same_address: { 'Retail Liquor Store': 'liquor_store' },
    },
  },

  tx_mixed_bev: {
    label: 'Texas Mixed Beverage Permits',
    kind: 'liquor_licence',
    publisher: 'Texas Comptroller of Public Accounts',
    wave: 2,
    cadence: 'monthly',
    national: false,
    state: 'TX',
    fetch: 'download',
    files: {
      active: {
        dataset: 'data.texas.gov/8f4g-cpk9',
        page: 'https://data.texas.gov/d/8f4g-cpk9',
        url: 'https://data.texas.gov/api/v3/views/8f4g-cpk9/export.csv',
        holds: 'Active Texas mixed beverage TABC permit holders (~35k bars and restaurants)',
        terms: { licence: PUBLIC_DOMAIN, read_on: '2026-12-06' },
      },
    },
    terms_verified: true,
    legal_check: false,
    // By industry code (NAICS): bars and restaurants. Kept off: caterers, private clubs, golf courses, hotels' own bars.
    publishable_pin: { nearby: { 722410: 'bar', 722511: 'restaurant', 722513: 'restaurant', 722514: 'restaurant', 722515: 'restaurant' } },
  },

  buffalo_biz: {
    label: 'City of Buffalo',
    kind: 'registration',
    publisher: 'City of Buffalo Office of Licenses',
    wave: 2,
    cadence: 'monthly',
    national: false,
    state: 'NY',
    fetch: 'download',
    files: {
      active: {
        dataset: 'data.buffalony.gov/qcyy-feh8',
        page: 'https://data.buffalony.gov/d/qcyy-feh8',
        url: 'https://data.buffalony.gov/api/v3/views/qcyy-feh8/export.csv',
        holds: 'Active City of Buffalo business licenses',
        terms: { licence: US_GOV, link: 'https://www.usa.gov/government-works', read_on: '2026-12-06' },
      },
    },
    terms_verified: true,
    legal_check: false,
  },

  ct_auto: {
    label: 'Connecticut DMV Auto Licenses',
    kind: 'contractor_licence',
    publisher: 'Connecticut Department of Motor Vehicles',
    wave: 2,
    cadence: 'monthly',
    national: false,
    state: 'CT',
    fetch: 'download',
    files: {
      active: {
        dataset: 'data.ct.gov/apne-w8c6',
        page: 'https://data.ct.gov/d/apne-w8c6',
        url: 'https://data.ct.gov/api/v3/views/apne-w8c6/export.csv',
        holds: 'Active Connecticut licensed automobile dealers and repairers (~5.4k)',
        terms: { licence: PUBLIC_DOMAIN, read_on: '2026-12-06' },
      },
    },
    terms_verified: true,
    legal_check: false,
  },

  moco_food: {
    label: 'Montgomery County Food Safety',
    kind: 'registration',
    publisher: 'Montgomery County, MD Department of Health and Human Services',
    wave: 2,
    cadence: 'monthly',
    national: false,
    state: 'MD',
    fetch: 'download',
    files: {
      inspections: {
        dataset: 'data.montgomerycountymd.gov/dkrp-gr48',
        page: 'https://data.montgomerycountymd.gov/d/dkrp-gr48',
        url: 'https://data.montgomerycountymd.gov/api/v3/views/dkrp-gr48/export.csv',
        holds: 'Active Montgomery County, MD food service facilities inspected since July 2024 (~13k); owner column is never read',
        terms: { licence: PUBLIC_DOMAIN, read_on: '2026-12-06' },
      },
    },
    terms_verified: true,
    legal_check: false,
    // Kept off: food trucks, nonprofits, schools and care homes, seasonal snack bars, temporary permits, farmers' markets.
    publishable_pin: {
      nearby: Object.fromEntries(['Food Service Facility License', 'Food License-New', 'Food License-Change in Ownership']
        .flatMap((licence) => ['High', 'Moderate', 'Low'].map((risk) => [`${licence}-${risk}`, 'food_and_drink']))),
    },
  },

  austin_food: {
    label: 'Austin Food Inspections',
    kind: 'registration',
    publisher: 'City of Austin Public Health',
    wave: 2,
    cadence: 'monthly',
    national: false,
    state: 'TX',
    fetch: 'download',
    files: {
      inspections: {
        dataset: 'datahub.austintexas.gov/ecmv-9xxi',
        page: 'https://datahub.austintexas.gov/d/ecmv-9xxi',
        url: 'https://datahub.austintexas.gov/api/v3/views/ecmv-9xxi/export.csv',
        holds: 'Active Austin, TX food establishments inspected within the past 3 years (~6.4k)',
        terms: { licence: PUBLIC_DOMAIN, read_on: '2026-12-06' },
      },
    },
    terms_verified: true,
    legal_check: false,
  },

  cambridge_food: {
    label: 'City of Cambridge',
    kind: 'registration',
    publisher: 'City of Cambridge Inspectional Services',
    wave: 2,
    cadence: 'monthly',
    national: false,
    state: 'MA',
    fetch: 'download',
    files: {
      permits: {
        dataset: 'data.cambridgema.gov/iect-ma2e',
        page: 'https://data.cambridgema.gov/d/iect-ma2e',
        url: 'https://data.cambridgema.gov/api/v3/views/iect-ma2e/export.csv',
        holds: 'Cambridge, MA food establishment permits (~7.1k); applicant name is never read',
        terms: { licence: PDDL, link: 'http://opendatacommons.org/licenses/pddl/1.0/', read_on: '2026-12-06' },
      },
    },
    terms_verified: true,
    legal_check: false,
  },

  boston_food: {
    label: 'City of Boston',
    kind: 'registration',
    publisher: 'City of Boston Inspectional Services & Licensing Board',
    wave: 2,
    cadence: 'monthly',
    national: false,
    state: 'MA',
    fetch: 'download',
    files: {
      food: {
        page: 'https://data.boston.gov/dataset/active-food-establishment-licenses',
        holds: 'Active Boston food establishment licenses (~3.4k)',
        terms: { licence: PDDL, link: 'http://opendatacommons.org/licenses/pddl/1.0/', read_on: '2026-12-06' },
      },
      licensing: {
        page: 'https://data.boston.gov/dataset/licensing-board-licenses',
        holds: 'Active Boston Licensing Board licenses (~3.7k); applicant and manager names are never read',
        terms: { licence: PDDL, link: 'http://opendatacommons.org/licenses/pddl/1.0/', read_on: '2026-12-06' },
      },
    },
    terms_verified: true,
    legal_check: false,
    // Kept off: food trucks, caterers and the Licensing Board's list, whose kinds aren't stores.
    publishable_pin: {
      nearby: { 'Eating & Drinking': 'food_and_drink', 'Eating & Drinking w/ Take Out': 'food_and_drink', 'Retail Food': 'grocery_store' },
    },
  },

  pgh_food: {
    label: 'Allegheny County Health Dept.',
    kind: 'registration',
    publisher: 'Allegheny County Health Department (WPRDC)',
    wave: 2,
    cadence: 'monthly',
    national: false,
    state: 'PA',
    fetch: 'download',
    files: {
      inspections: {
        page: 'https://data.wprdc.org/dataset/allegheny-county-restaurant-food-facility-inspection-violations',
        url: 'https://data.wprdc.org/datastore/dump/1c9cf8d8-f3db-4364-b925-d7078c2fb02f',
        holds: 'Active Allegheny County / Pittsburgh food facilities (~5.2k, deduplicated to latest inspection)',
        terms: { licence: CC0, link: 'https://creativecommons.org/publicdomain/zero/1.0/', read_on: '2026-12-06' },
      },
    },
    terms_verified: true,
    legal_check: false,
    // By its category number. Kept off: schools, churches, clubs, institutions, warehouses, caterers, food trucks.
    publishable_pin: {
      nearby: {
        201: 'restaurant_or_bar', 202: 'restaurant_or_bar', 211: 'restaurant', 212: 'restaurant', 111: 'supermarket', 112: 'supermarket',
        113: 'convenience_store', 114: 'convenience_store', 117: 'bakery', 118: 'bakery',
      },
      same_address: { 115: 'store', 116: 'store' },
    },
  },

  // ── Wave 2D: Additional free ($0) federal, state, district & municipal public-record registries ─────────────────────
  sba_loans: {
    label: 'U.S. Small Business Administration',
    kind: 'registration',
    publisher: 'U.S. Small Business Administration (7(a) & 504 FOIA)',
    wave: 2,
    cadence: 'quarterly',
    national: true,
    fetch: 'download',
    files: {
      loans_7a: {
        page: 'https://data.sba.gov/dataset/7-a-504-foia',
        holds: 'Active and recent (FY2020+) SBA 7(a) small business borrowers nationwide, excluding charged-off and cancelled loans',
        terms: { licence: US_GOV, link: 'https://www.usa.gov/publicdomain/label/1.0/', read_on: '2026-12-27' },
      },
      loans_7a_older: {
        page: 'https://data.sba.gov/dataset/7-a-504-foia',
        holds: 'SBA 7(a) borrowers of FY2010 to FY2019 whose loan is still being repaid',
        terms: { licence: US_GOV, link: 'https://www.usa.gov/publicdomain/label/1.0/', read_on: '2026-12-28' },
      },
      loans_504: {
        page: 'https://data.sba.gov/dataset/7-a-504-foia',
        holds: 'Active and recent (FY2020+) SBA 504 small business borrowers nationwide, excluding charged-off and cancelled loans',
        terms: { licence: US_GOV, link: 'https://www.usa.gov/publicdomain/label/1.0/', read_on: '2026-12-27' },
      },
    },
    terms_verified: true,
    legal_check: false,
  },

  dc_corp: {
    label: 'DC Corporate Registration',
    kind: 'registration',
    publisher: 'District of Columbia Department of Licensing and Consumer Protection',
    wave: 2,
    cadence: 'monthly',
    national: false,
    state: 'DC',
    fetch: 'download',
    files: {
      active: {
        dataset: 'opendata.dc.gov/corporate-registration',
        page: 'https://opendata.dc.gov/pages/terms-of-use',
        url: 'https://maps2.dcgis.dc.gov/dcgis/rest/services/DCGIS_DATA/Business_Licensing_and_Grants_WebMercator/FeatureServer/0/query',
        holds: 'Active DC-located corporate registrations (~65k; registered agent names are never fetched)',
        terms: { licence: CC0, link: 'https://creativecommons.org/publicdomain/zero/1.0/', read_on: '2026-12-27' },
      },
    },
    terms_verified: true,
    legal_check: false,
  },

  tx_tdlr: {
    label: 'Texas TDLR Licensing',
    kind: 'contractor_licence',
    publisher: 'Texas Department of Licensing and Regulation',
    wave: 2,
    cadence: 'monthly',
    national: false,
    state: 'TX',
    fetch: 'download',
    files: {
      active: {
        dataset: 'data.texas.gov/7358-krk7',
        page: 'https://data.texas.gov/d/7358-krk7',
        url: 'https://data.texas.gov/api/v3/views/7358-krk7/export.csv',
        holds: 'Active Texas TDLR trade and occupational licenses (~1.01M; ~105k shops/contractors plus ~905k individual credentials findable by number only; owner names go to private_people)',
        terms: {
          licence: NO_LABEL,
          read_on: '2026-12-27',
          note: "State of Texas open-data trade licensing portal, no licence label. Covered by the founder's sign-off of 2026-12-27 (REGISTRY_SIGN_OFF).",
        },
      },
    },
    terms_verified: Boolean(REGISTRY_SIGN_OFF.signed_on),
    legal_check: true,
  },

  tx_insurance: {
    label: 'Texas Dept. of Insurance',
    kind: 'registration',
    publisher: 'Texas Department of Insurance',
    wave: 2,
    cadence: 'monthly',
    national: false,
    state: 'TX',
    fetch: 'download',
    files: {
      active: {
        dataset: 'data.texas.gov/3yqc-fcdt',
        page: 'https://data.texas.gov/d/3yqc-fcdt',
        url: 'https://data.texas.gov/api/v3/views/3yqc-fcdt/export.csv',
        holds: 'Active Texas-based insurance agencies and brokerages (~23k organizations)',
        terms: {
          licence: NO_LABEL,
          read_on: '2026-12-27',
          note: "State of Texas open-data insurance agency registry, no licence label. Covered by the founder's sign-off of 2026-12-27 (REGISTRY_SIGN_OFF).",
        },
      },
    },
    terms_verified: Boolean(REGISTRY_SIGN_OFF.signed_on),
    legal_check: true,
  },

  fl_dbpr: {
    label: 'Florida DBPR Licensing',
    kind: 'contractor_licence',
    publisher: 'Florida Department of Business and Professional Regulation',
    wave: 2,
    cadence: 'monthly',
    national: false,
    state: 'FL',
    fetch: 'download',
    files: {
      construction: {
        page: 'https://www2.myfloridalicense.com/construction-industry/public-records/',
        url: 'https://www2.myfloridalicense.com/sto/file_download/extracts/CONSTRUCTIONLICENSE_1.csv',
        holds: 'Active Florida construction contractor licenses (qualifiers without a company name are individual credentials; qualifier names go to private_people)',
        terms: {
          licence: NO_LABEL,
          read_on: '2026-12-27',
          note: "Florida Sunshine Law instant public-record extract, no licence label. Covered by the founder's sign-off of 2026-12-27 (REGISTRY_SIGN_OFF).",
        },
      },
      cosmetology: {
        page: 'https://www2.myfloridalicense.com/cosmetology/public-records/',
        url: 'https://www2.myfloridalicense.com/sto/file_download/extracts/COSMETOLOGYLICENSE_1.csv',
        holds: 'Active Florida cosmetology salons and individual credentials (salon owner names go to private_people; individual licensees are findable by number only)',
        terms: {
          licence: NO_LABEL,
          read_on: '2026-12-27',
          note: "Florida Sunshine Law instant public-record extract, no licence label. Covered by the founder's sign-off of 2026-12-27 (REGISTRY_SIGN_OFF).",
        },
      },
      real_estate: {
        page: 'https://www2.myfloridalicense.com/real-estate-commission/public-records/',
        url: 'https://www2.myfloridalicense.com/sto/file_download/extracts/RealEstateCorpLicense.csv',
        holds: 'Active Florida real estate corporations and brokerages',
        terms: {
          licence: NO_LABEL,
          read_on: '2026-12-27',
          note: "Florida Sunshine Law instant public-record extract, no licence label. Covered by the founder's sign-off of 2026-12-27 (REGISTRY_SIGN_OFF).",
        },
      },
    },
    terms_verified: Boolean(REGISTRY_SIGN_OFF.signed_on),
    legal_check: true,
  },

  ny_liquor: {
    label: 'New York Liquor Authority',
    kind: 'liquor_licence',
    publisher: 'New York State Liquor Authority',
    wave: 2,
    cadence: 'monthly',
    national: false,
    state: 'NY',
    fetch: 'download',
    files: {
      active: {
        dataset: 'data.ny.gov/9s3h-dpkz',
        page: 'https://data.ny.gov/d/9s3h-dpkz',
        url: 'https://data.ny.gov/api/v3/views/9s3h-dpkz/export.csv',
        holds: 'Active New York State Liquor Authority licenses (~58.6k restaurants, bars, stores, and producers)',
        terms: {
          licence: NO_LABEL,
          read_on: '2026-12-27',
          note: "State of New York open-data portal, no licence label. Covered by the founder's sign-off of 2026-12-27 (REGISTRY_SIGN_OFF).",
        },
      },
    },
    terms_verified: Boolean(REGISTRY_SIGN_OFF.signed_on),
    legal_check: true,
    // Kept off: clubs, caterers, producers and farms, wholesalers, shippers, vessels, stadiums, bed and breakfasts, and the
    // extra bars and temporary permits a licensee holds beside its licence.
    publishable_pin: {
      nearby: {
        Restaurant: 'restaurant_or_bar', 'Food & Beverage Business': 'restaurant_or_bar', 'Restaurant Brewer': 'brewpub', Cabaret: 'nightclub',
        Hotel: 'hotel', 'Grocery Store': 'grocery_store', 'Drug Store': 'pharmacy', 'Liquor Store': 'liquor_store', 'Wine Store': 'liquor_store',
      },
    },
  },

  ny_beauty: {
    label: 'New York DOS Salons & Barbers',
    kind: 'registration',
    publisher: 'New York Department of State, Division of Licensing Services',
    wave: 2,
    cadence: 'monthly',
    national: false,
    state: 'NY',
    fetch: 'download',
    files: {
      active: {
        dataset: 'data.ny.gov/y3u4-jbgh',
        page: 'https://data.ny.gov/d/y3u4-jbgh',
        url: 'https://data.ny.gov/api/v3/views/y3u4-jbgh/export.csv',
        holds: 'Active New York appearance enhancement and barber businesses (~32.7k); license holder names go to private_people',
        terms: {
          licence: NO_LABEL,
          read_on: '2026-12-27',
          note: "State of New York open-data portal, no licence label. Covered by the founder's sign-off of 2026-12-27 (REGISTRY_SIGN_OFF).",
        },
      },
    },
    terms_verified: Boolean(REGISTRY_SIGN_OFF.signed_on),
    legal_check: true,
  },

  ny_contractors: {
    label: 'New York DOL Contractors',
    kind: 'contractor_licence',
    publisher: 'New York State Department of Labor',
    wave: 2,
    cadence: 'monthly',
    national: false,
    state: 'NY',
    fetch: 'download',
    files: {
      active: {
        dataset: 'data.ny.gov/i4jv-zkey',
        page: 'https://data.ny.gov/d/i4jv-zkey',
        url: 'https://data.ny.gov/api/v3/views/i4jv-zkey/export.csv',
        holds: 'Active New York public-work contractor registry certificates (~15.6k); officer names go to private_people',
        terms: {
          licence: NO_LABEL,
          read_on: '2026-12-27',
          note: "State of New York open-data portal, no licence label. Covered by the founder's sign-off of 2026-12-27 (REGISTRY_SIGN_OFF).",
        },
      },
    },
    terms_verified: Boolean(REGISTRY_SIGN_OFF.signed_on),
    legal_check: true,
  },

  ny_food_retail: {
    label: 'New York Retail Food Stores',
    kind: 'registration',
    publisher: 'New York State Department of Agriculture and Markets',
    wave: 2,
    cadence: 'monthly',
    national: false,
    state: 'NY',
    fetch: 'download',
    files: {
      active: {
        dataset: 'data.ny.gov/9a8c-vfzj',
        page: 'https://data.ny.gov/d/9a8c-vfzj',
        url: 'https://data.ny.gov/api/v3/views/9a8c-vfzj/export.csv',
        holds: 'Active New York retail food stores, groceries, and markets (~23.7k)',
        terms: {
          licence: NO_LABEL,
          read_on: '2026-12-27',
          note: "State of New York open-data portal, no licence label. Covered by the founder's sign-off of 2026-12-27 (REGISTRY_SIGN_OFF).",
        },
      },
    },
    terms_verified: Boolean(REGISTRY_SIGN_OFF.signed_on),
    legal_check: true,
    // Kept off: manufacturers, warehouses and other kinds that aren't a store.
    publishable_pin: {
      nearby: { Store: 'grocery_store' },
    },
  },

  ny_food_service: {
    label: 'New York Food Safety',
    kind: 'registration',
    publisher: 'New York State Department of Health',
    wave: 2,
    cadence: 'monthly',
    national: false,
    state: 'NY',
    fetch: 'download',
    files: {
      inspections: {
        dataset: 'health.data.ny.gov/cnih-y5dw',
        page: 'https://health.data.ny.gov/d/cnih-y5dw',
        url: 'https://health.data.ny.gov/api/v3/views/cnih-y5dw/export.csv',
        holds: 'Active New York food service establishments outside NYC (~21.6k); operator names go to private_people',
        terms: {
          licence: NO_LABEL,
          read_on: '2026-12-27',
          note: "State of New York Health Data portal, no licence label. Covered by the founder's sign-off of 2026-12-27 (REGISTRY_SIGN_OFF).",
        },
      },
    },
    terms_verified: Boolean(REGISTRY_SIGN_OFF.signed_on),
    legal_check: true,
    // Kept off: schools, camps, day care, churches, meals for older people, commissaries.
    publishable_pin: {
      nearby: {
        'Food Service Establishment - Restaurant': 'food_and_drink', 'Food Service Establishment - Food Service Establishment': 'food_and_drink',
        'Food Service Establishment - Restaurant/Catering Operation': 'food_and_drink', 'Food Service Establishment - Tavern': 'bar',
        'Food Service Establishment - Bakery': 'bakery', 'Food Service Establishment - Delicatessen': 'food_and_drink',
        'Food Service Establishment - Ice Cream Store': 'ice_cream_shop', 'Food Service Establishment - Frozen Desserts': 'ice_cream_shop',
      },
    },
  },

  ny_realestate: {
    label: 'New York DOS Real Estate',
    kind: 'contractor_licence',
    publisher: 'New York Department of State, Division of Licensing Services',
    wave: 2,
    cadence: 'monthly',
    national: false,
    state: 'NY',
    fetch: 'download',
    files: {
      active: {
        dataset: 'data.ny.gov/yg7h-zjbf',
        page: 'https://data.ny.gov/d/yg7h-zjbf',
        url: 'https://data.ny.gov/api/v3/views/yg7h-zjbf/export.csv',
        holds: 'Active New York real estate brokerages (~43k) and individual licensees (~103k findable by number only)',
        terms: {
          licence: NO_LABEL,
          read_on: '2026-12-27',
          note: "State of New York open-data portal, no licence label. Covered by the founder's sign-off of 2026-12-27 (REGISTRY_SIGN_OFF).",
        },
      },
    },
    terms_verified: Boolean(REGISTRY_SIGN_OFF.signed_on),
    legal_check: true,
  },

  mo_liquor: {
    label: 'Missouri Alcohol & Tobacco Control',
    kind: 'liquor_licence',
    publisher: 'Missouri Division of Alcohol and Tobacco Control',
    wave: 2,
    cadence: 'monthly',
    national: false,
    state: 'MO',
    fetch: 'download',
    files: {
      active: {
        dataset: 'data.mo.gov/yyhn-562y',
        page: 'https://data.mo.gov/d/yyhn-562y',
        url: 'https://data.mo.gov/api/v3/views/yyhn-562y/export.csv',
        holds: 'Active Missouri alcohol licenses (~20k+ unique establishments); manager names go to private_people and manager phones are never read',
        terms: {
          licence: NO_LABEL,
          read_on: '2026-12-27',
          note: "State of Missouri open-data portal, no licence label. Covered by the founder's sign-off of 2026-12-27 (REGISTRY_SIGN_OFF).",
        },
      },
    },
    terms_verified: Boolean(REGISTRY_SIGN_OFF.signed_on),
    legal_check: true,
    // Kept off: solicitors, shippers, wholesalers, producers, caterers, boats, fairs, and clubs ("Tax Exempt").
    publishable_pin: {
      nearby: {
        'Retail by Drink': 'restaurant_or_bar', 'Retail by Drink - Resort': 'restaurant_or_bar', 'Beer & Light Wine by Drink': 'restaurant_or_bar',
        'Beer by Drink': 'restaurant_or_bar',
      },
      same_address: { 'Original Package Liquor': 'store', 'Original Package - Beer Only': 'store' },
    },
  },

  sd_biz: {
    label: 'City of San Diego',
    kind: 'registration',
    publisher: 'City of San Diego Office of the City Treasurer',
    wave: 2,
    cadence: 'monthly',
    national: false,
    state: 'CA',
    fetch: 'download',
    files: {
      active: {
        page: 'https://data.sandiego.gov/datasets/business-listings/',
        url: 'https://seshat.datasd.org/business_tax_certificates/sd_businesses_active_datasd.csv',
        holds: 'Active San Diego business tax certificates (~85k CA businesses with DBA and NAICS; individual owner names go to private_people)',
        terms: {
          licence: NO_LABEL,
          read_on: '2026-12-27',
          note: "City of San Diego open-data portal, no licence label on dataset page. Covered by the founder's sign-off of 2026-12-27 (REGISTRY_SIGN_OFF).",
        },
      },
    },
    terms_verified: Boolean(REGISTRY_SIGN_OFF.signed_on),
    legal_check: true,
  },

  berkeley_biz: {
    label: 'City of Berkeley',
    kind: 'registration',
    publisher: 'City of Berkeley Finance Department',
    wave: 2,
    cadence: 'monthly',
    national: false,
    state: 'CA',
    fetch: 'download',
    files: {
      active: {
        dataset: 'data.cityofberkeley.info/rwnf-bu3w',
        page: 'https://data.cityofberkeley.info/d/rwnf-bu3w',
        url: 'https://data.cityofberkeley.info/api/v3/views/rwnf-bu3w/export.csv',
        holds: 'Active Berkeley, CA business licenses (~12.1k with DBA and NAICS)',
        terms: {
          licence: NO_LABEL,
          read_on: '2026-12-27',
          note: "City of Berkeley open-data portal, no licence label. Covered by the founder's sign-off of 2026-12-27 (REGISTRY_SIGN_OFF).",
        },
      },
    },
    terms_verified: Boolean(REGISTRY_SIGN_OFF.signed_on),
    legal_check: true,
  },

  nyc_dcwp: {
    label: 'NYC Dept. of Consumer & Worker Protection',
    kind: 'registration',
    publisher: 'City of New York Department of Consumer and Worker Protection',
    wave: 2,
    cadence: 'monthly',
    national: false,
    state: 'NY',
    fetch: 'download',
    files: {
      active: {
        dataset: 'data.cityofnewyork.us/w7w3-xahh',
        page: 'https://data.cityofnewyork.us/d/w7w3-xahh',
        url: 'https://data.cityofnewyork.us/api/v3/views/w7w3-xahh/export.csv',
        holds: 'Active NYC DCWP issued business licenses (~75k with trade name, category, and address)',
        terms: {
          licence: NO_LABEL,
          read_on: '2026-12-27',
          note: "NYC Open Data public-record portal, no licence label. Covered by the founder's sign-off of 2026-12-27 (REGISTRY_SIGN_OFF).",
        },
      },
    },
    terms_verified: Boolean(REGISTRY_SIGN_OFF.signed_on),
    legal_check: true,
  },

  nyc_food: {
    label: 'NYC Food Safety',
    kind: 'registration',
    publisher: 'City of New York Department of Health and Mental Hygiene',
    wave: 2,
    cadence: 'monthly',
    national: false,
    state: 'NY',
    fetch: 'download',
    files: {
      inspections: {
        dataset: 'data.cityofnewyork.us/43nn-pn8j',
        page: 'https://data.cityofnewyork.us/d/43nn-pn8j',
        url: 'https://data.cityofnewyork.us/resource/43nn-pn8j.json',
        holds: 'Active NYC restaurants inspected within the past 3 years (~27k–31k unique establishments aggregated server-side by CAMIS)',
        terms: {
          licence: NO_LABEL,
          read_on: '2026-12-27',
          note: "NYC Open Data public-record portal, no licence label. Covered by the founder's sign-off of 2026-12-27 (REGISTRY_SIGN_OFF).",
        },
      },
    },
    terms_verified: Boolean(REGISTRY_SIGN_OFF.signed_on),
    legal_check: true,
    // Kept off: a place not inspected yet.
    publishable_pin: {
      nearby: { Restaurant: 'food_and_drink' },
    },
  },

  tacoma_biz: {
    label: 'City of Tacoma',
    kind: 'registration',
    publisher: 'City of Tacoma Tax and License Division',
    wave: 2,
    cadence: 'monthly',
    national: false,
    state: 'WA',
    fetch: 'download',
    files: {
      active: {
        dataset: 'geohub.cityoftacoma.org/business-licenses',
        page: 'https://geohub.cityoftacoma.org/',
        url: 'https://services3.arcgis.com/SCwJH1pD8WSn5T5y/arcgis/rest/services/Business_Licenses/FeatureServer/0/query',
        holds: 'Active Tacoma, WA business licenses (~22k, excluding rideshare/TNC driver entries)',
        terms: {
          licence: NO_LABEL,
          read_on: '2026-12-27',
          note: "City of Tacoma Open Data portal (standard disclaimer). Covered by the founder's sign-off of 2026-12-27 (REGISTRY_SIGN_OFF).",
        },
      },
    },
    terms_verified: Boolean(REGISTRY_SIGN_OFF.signed_on),
    legal_check: true,
  },

  lasvegas_biz: {
    label: 'City of Las Vegas',
    kind: 'registration',
    publisher: 'City of Las Vegas Business Licensing Division',
    wave: 2,
    cadence: 'monthly',
    national: false,
    state: 'NV',
    fetch: 'download',
    files: {
      active: {
        dataset: 'opendataportal-lasvegas.opendata.arcgis.com/business-licenses',
        page: 'https://opendataportal-lasvegas.opendata.arcgis.com/',
        url: 'https://services1.arcgis.com/F1v0ufATbBQScMtY/arcgis/rest/services/Business_Licenses_OpenData/FeatureServer/0/query',
        holds: 'Active City of Las Vegas business licenses (~60k NV businesses; owner names are never fetched)',
        terms: {
          licence: NO_LABEL,
          read_on: '2026-12-27',
          note: "City of Las Vegas Open Data portal (standard disclaimer). Covered by the founder's sign-off of 2026-12-27 (REGISTRY_SIGN_OFF).",
        },
      },
    },
    terms_verified: Boolean(REGISTRY_SIGN_OFF.signed_on),
    legal_check: true,
  },

  tucson_biz: {
    label: 'City of Tucson',
    kind: 'registration',
    publisher: 'City of Tucson Finance Department',
    wave: 2,
    cadence: 'monthly',
    national: false,
    state: 'AZ',
    fetch: 'download',
    files: {
      active: {
        dataset: 'gisdata.tucsonaz.gov/business-licenses',
        page: 'https://gisdata.tucsonaz.gov/',
        url: 'https://gis.tucsonaz.gov/arcgis/rest/services/PublicMaps/OpenData_EconomicDevelopment/MapServer/3/query',
        holds: 'Active City of Tucson business licenses (~31.6k AZ businesses; home-occupation flag honored)',
        terms: {
          licence: NO_LABEL,
          read_on: '2026-12-27',
          note: "City of Tucson Open Data portal (standard disclaimer). Covered by the founder's sign-off of 2026-12-27 (REGISTRY_SIGN_OFF).",
        },
      },
    },
    terms_verified: Boolean(REGISTRY_SIGN_OFF.signed_on),
    legal_check: true,
  },

  philly_biz: {
    label: 'City of Philadelphia',
    kind: 'registration',
    publisher: 'City of Philadelphia Department of Licenses and Inspections',
    wave: 2,
    cadence: 'monthly',
    national: false,
    state: 'PA',
    fetch: 'download',
    files: {
      active: {
        dataset: 'opendataphilly.org/business-licenses',
        page: 'https://opendataphilly.org/datasets/licenses-and-inspections-business-licenses/',
        url: 'https://phl.carto.com/api/v2/sql',
        holds: 'Active Philadelphia commercial business licenses (~15k, excluding residential rental/vacant/dumpster permits; owner contact columns are never fetched)',
        terms: {
          licence: NO_LABEL,
          read_on: '2026-12-27',
          note: "City of Philadelphia OpenDataPhilly public-record feed. Covered by the founder's sign-off of 2026-12-27 (REGISTRY_SIGN_OFF).",
        },
      },
    },
    terms_verified: Boolean(REGISTRY_SIGN_OFF.signed_on),
    legal_check: true,
  },

  norfolk_biz: {
    label: 'City of Norfolk',
    kind: 'registration',
    publisher: 'City of Norfolk Commissioner of the Revenue',
    wave: 2,
    cadence: 'monthly',
    national: false,
    state: 'VA',
    fetch: 'download',
    files: {
      active: {
        dataset: 'data.norfolk.gov/dpi6-sct5',
        page: 'https://data.norfolk.gov/d/dpi6-sct5',
        url: 'https://data.norfolk.gov/api/v3/views/dpi6-sct5/export.csv',
        holds: 'Active Norfolk, VA business licenses (~10.6k with NAICS); primary owner names go to private_people',
        terms: {
          licence: NO_LABEL,
          read_on: '2026-12-27',
          note: "City of Norfolk Open Data portal, no licence label. Covered by the founder's sign-off of 2026-12-27 (REGISTRY_SIGN_OFF).",
        },
      },
    },
    terms_verified: Boolean(REGISTRY_SIGN_OFF.signed_on),
    legal_check: true,
  },

  de_food: {
    label: 'Delaware Food Safety',
    kind: 'registration',
    publisher: 'State of Delaware Division of Public Health',
    wave: 2,
    cadence: 'monthly',
    national: false,
    state: 'DE',
    fetch: 'download',
    files: {
      inspections: {
        dataset: 'data.delaware.gov/384s-wygj',
        page: 'https://data.delaware.gov/d/384s-wygj',
        url: 'https://data.delaware.gov/api/v3/views/384s-wygj/export.csv',
        holds: 'Active Delaware food establishments inspected within the past 3 years (~3.5k unique)',
        terms: { licence: PUBLIC_DOMAIN, read_on: '2026-12-27' },
      },
    },
    terms_verified: true,
    legal_check: false,
    // The list has no kinds, so other storefronts have to be at the address.
    publishable_pin: {
      same_address: { 'Food establishment': 'food_and_drink' },
    },
  },

  pgc_food: {
    label: "Prince George's County Food Safety",
    kind: 'registration',
    publisher: "Prince George's County, MD Health Department",
    wave: 2,
    cadence: 'monthly',
    national: false,
    state: 'MD',
    fetch: 'download',
    files: {
      inspections: {
        dataset: 'data.princegeorgescountymd.gov/umjn-t2iz',
        page: 'https://data.princegeorgescountymd.gov/d/umjn-t2iz',
        url: 'https://data.princegeorgescountymd.gov/api/v3/views/umjn-t2iz/export.csv',
        holds: "Active Prince George's County, MD food establishments inspected within the past 3 years (~3.5k unique)",
        terms: {
          licence: NO_LABEL,
          read_on: '2026-12-27',
          note: "Prince George's County open-data portal, no licence label. Covered by the founder's sign-off of 2026-12-27 (REGISTRY_SIGN_OFF).",
        },
      },
    },
    terms_verified: Boolean(REGISTRY_SIGN_OFF.signed_on),
    legal_check: true,
  },

  brla_food: {
    label: 'East Baton Rouge Food Safety',
    kind: 'registration',
    publisher: 'City of Baton Rouge / Parish of East Baton Rouge',
    wave: 2,
    cadence: 'monthly',
    national: false,
    state: 'LA',
    fetch: 'download',
    files: {
      inspections: {
        dataset: 'data.brla.gov/ux2t-b9wr',
        page: 'https://data.brla.gov/d/ux2t-b9wr',
        url: 'https://data.brla.gov/api/v3/views/ux2t-b9wr/export.csv',
        holds: 'Active East Baton Rouge Parish food establishments inspected within the past 3 years (~3k–6k unique)',
        terms: { licence: PUBLIC_DOMAIN, read_on: '2026-12-27' },
      },
    },
    terms_verified: true,
    legal_check: false,
  },

  fairfax_food: {
    label: 'Fairfax County Food Safety',
    kind: 'registration',
    publisher: 'Fairfax County, VA Health Department',
    wave: 2,
    cadence: 'monthly',
    national: false,
    state: 'VA',
    fetch: 'download',
    files: {
      permits: {
        dataset: 'data-fairfaxcountygis.opendata.arcgis.com/permitted-food-establishments',
        page: 'https://www.fairfaxcounty.gov/gispub2/rest/services/Health/PermittedFoodEstablishments/FeatureServer/0',
        url: 'https://www.fairfaxcounty.gov/gispub2/rest/services/Health/PermittedFoodEstablishments/FeatureServer/0/query',
        holds: 'Active Fairfax County, VA permitted food establishments (~3.6k, excluding public schools, jails, and vending)',
        terms: {
          licence: NO_LABEL,
          read_on: '2026-12-27',
          note: "Fairfax County GIS Open Data portal (standard disclaimer). Covered by the founder's sign-off of 2026-12-27 (REGISTRY_SIGN_OFF).",
        },
      },
    },
    terms_verified: Boolean(REGISTRY_SIGN_OFF.signed_on),
    legal_check: true,
    // Kept off: schools, child and adult care, hospitals, caterers, commissaries, hotel breakfasts.
    publishable_pin: {
      nearby: {
        'Full Service Restaurant': 'restaurant', 'Fast Food Restaurant': 'food_and_drink', 'Carry Out Food Service': 'food_and_drink',
        'Grocery Store Food Service': 'grocery_store', 'Convenience Store Food Service': 'convenience_store', Bakery: 'bakery',
      },
    },
  },

  louisville_food: {
    label: 'Louisville Metro Food Safety',
    kind: 'registration',
    publisher: 'Louisville Metro Department of Public Health and Wellness',
    wave: 2,
    cadence: 'monthly',
    national: false,
    state: 'KY',
    fetch: 'download',
    files: {
      permits: {
        dataset: 'data.louisvilleky.gov/permitted-food-service-establishments',
        page: 'https://data.louisvilleky.gov/',
        url: 'https://services1.arcgis.com/79kfd2K6fskCAkyg/arcgis/rest/services/Louisville_Metro_KY_Permitted_Food_Service_Establishments/FeatureServer/0/query',
        holds: 'Active Louisville Metro, KY permitted food service establishments (~3.4k)',
        terms: {
          licence: NO_LABEL,
          read_on: '2026-12-27',
          note: "Louisville Metro Open Data portal (standard disclaimer). Covered by the founder's sign-off of 2026-12-27 (REGISTRY_SIGN_OFF).",
        },
      },
    },
    terms_verified: Boolean(REGISTRY_SIGN_OFF.signed_on),
    legal_check: true,
    // Kept off: schools, child care, hospitals, caterers, commissaries, mobile units, concessions.
    publishable_pin: {
      nearby: {
        'FOOD SERVICE': 'food_and_drink', 'RETAIL-FOOD  10,000 SQ FT OR LESS': 'grocery_store', 'RETAIL-FOOD  10,001 SQ FT OR OVER': 'supermarket',
        'SUPERMARKET WITH PROCESSING': 'supermarket', 'RETAIL BAKERY': 'bakery',
      },
      same_address: { 'PRE-PACKAGED RETAIL': 'store' },
    },
  },

  // ── Wave 2E: Final free ($0) state, district & municipal registries ────────────────────────────────────────────────
  ak_biz: {
    label: 'Alaska Business Licensing',
    kind: 'registration',
    publisher: 'Alaska Department of Commerce, Community, and Economic Development',
    wave: 2,
    cadence: 'monthly',
    national: false,
    state: 'AK',
    fetch: 'download',
    files: {
      active: {
        dataset: 'maps.commerce.alaska.gov Economics_Related/Business_Licenses, layer 2',
        page: 'https://maps.commerce.alaska.gov/server/rest/services/Economics_Related/Business_Licenses/MapServer/2',
        url: 'https://maps.commerce.alaska.gov/server/rest/services/Economics_Related/Business_Licenses/MapServer/2/query',
        holds: 'Active statewide Alaska business licenses (~85.9k); Owners column is never fetched',
        terms: {
          licence: NO_LABEL,
          read_on: '2026-12-27',
          note: "State of Alaska DCCED public ArcGIS map service, no licence label. Covered by the founder's sign-off of 2026-12-27 (REGISTRY_SIGN_OFF).",
        },
      },
    },
    terms_verified: Boolean(REGISTRY_SIGN_OFF.signed_on),
    legal_check: true,
  },

  fl_dbpr_hr: {
    label: 'Florida DBPR Hotels & Restaurants',
    kind: 'registration',
    publisher: 'Florida Department of Business and Professional Regulation, Division of Hotels and Restaurants',
    wave: 2,
    cadence: 'monthly',
    national: false,
    state: 'FL',
    fetch: 'download',
    files: {
      food: {
        page: 'https://www.myfloridalicense.com/DBPR/hotels-restaurants/public-records-food-service/',
        url: 'https://www2.myfloridalicense.com/sto/file_download/extracts/hrfood{district}.csv',
        holds: 'Active Florida DBPR licensed food service establishments across districts 1-7 (~55k-65k restaurants, cafes, caterers)',
        terms: {
          licence: NO_LABEL,
          read_on: '2026-12-27',
          note: "Florida Sunshine Law instant public-record extract, no licence label. Covered by the founder's sign-off of 2026-12-27 (REGISTRY_SIGN_OFF).",
        },
      },
      lodging: {
        page: 'https://www.myfloridalicense.com/DBPR/hotels-restaurants/public-records-lodging/',
        url: 'https://www2.myfloridalicense.com/sto/file_download/extracts/hrlodge{district}.csv',
        holds: 'Active Florida DBPR commercial hotels, motels, and bed-and-breakfasts across districts 1-7 (excluding residential apartments and vacation-rental homes/condos)',
        terms: {
          licence: NO_LABEL,
          read_on: '2026-12-27',
          note: "Florida Sunshine Law instant public-record extract, no licence label. Covered by the founder's sign-off of 2026-12-27 (REGISTRY_SIGN_OFF).",
        },
      },
    },
    terms_verified: Boolean(REGISTRY_SIGN_OFF.signed_on),
    legal_check: true,
    // By its rank code. Kept off: food trucks and carts, caterers, bed and breakfasts, and a place not inspected yet.
    publishable_pin: {
      nearby: { SEAT: 'food_and_drink', NOST: 'food_and_drink', HOTL: 'hotel', MOTL: 'motel' },
    },
  },

  chicago_biz: {
    label: 'City of Chicago',
    kind: 'registration',
    publisher: 'City of Chicago Department of Business Affairs and Consumer Protection',
    wave: 2,
    cadence: 'monthly',
    national: false,
    state: 'IL',
    fetch: 'download',
    files: {
      active: {
        dataset: 'data.cityofchicago.org/uupf-x98q',
        page: 'https://data.cityofchicago.org/d/uupf-x98q',
        url: 'https://data.cityofchicago.org/api/v3/views/uupf-x98q/export.csv',
        holds: 'Current active City of Chicago business licenses (~53k active records deduplicated by account and site)',
        terms: {
          licence: 'City of Chicago Data Terms of Use',
          link: 'https://www.chicago.gov/city/en/narr/foia/data_disclaimer.html',
          read_on: '2026-12-27',
          note: "Required verbatim City of Chicago disclaimer is displayed on /about/data-sources. Covered by the founder's sign-off of 2026-12-27 (REGISTRY_SIGN_OFF).",
        },
      },
    },
    terms_verified: Boolean(REGISTRY_SIGN_OFF.signed_on),
    legal_check: true,
    // Kept off: the general "Limited Business License" and "Regulated Business License", which many hold at home, and
    // whoever cooks, sells or caters elsewhere (the reader leaves those out).
    publishable_pin: {
      nearby: {
        'Retail Food Establishment': 'food_and_drink', Tavern: 'bar', 'Consumption on Premises - Incidental Activity': 'restaurant_or_bar',
        'Filling Station': 'gas_station',
      },
      same_address: { 'Package Goods': 'liquor_store' },
    },
  },

  chicago_food: {
    label: 'Chicago Food Safety',
    kind: 'registration',
    publisher: 'City of Chicago Department of Public Health',
    wave: 2,
    cadence: 'monthly',
    national: false,
    state: 'IL',
    fetch: 'download',
    files: {
      inspections: {
        dataset: 'data.cityofchicago.org/4ijn-s7e5',
        page: 'https://data.cityofchicago.org/d/4ijn-s7e5',
        url: 'https://data.cityofchicago.org/api/v3/views/4ijn-s7e5/export.csv',
        holds: 'Active Chicago food establishments inspected within the past 3 years (~18k+ unique, excluding Out of Business results)',
        terms: {
          licence: 'City of Chicago Data Terms of Use',
          link: 'https://www.chicago.gov/city/en/narr/foia/data_disclaimer.html',
          read_on: '2026-12-27',
          note: "Required verbatim City of Chicago disclaimer is displayed on /about/data-sources. Covered by the founder's sign-off of 2026-12-27 (REGISTRY_SIGN_OFF).",
        },
      },
    },
    terms_verified: Boolean(REGISTRY_SIGN_OFF.signed_on),
    legal_check: true,
    // Kept off: schools, day care, senior meals ("Golden Diner"), hospitals, shelters, shared kitchens, food trucks, caterers, wholesalers.
    publishable_pin: {
      nearby: {
        Restaurant: 'food_and_drink', 'Grocery Store': 'grocery_store', Bakery: 'bakery', TAVERN: 'bar',
      },
      same_address: { Liquor: 'liquor_store' },
    },
  },

  ny_tobacco: {
    label: 'New York Retail Tobacco Dealers',
    kind: 'registration',
    publisher: 'New York State Department of Taxation and Finance',
    wave: 2,
    cadence: 'monthly',
    national: false,
    state: 'NY',
    fetch: 'download',
    files: {
      active: {
        dataset: 'data.ny.gov/55xf-9jat',
        page: 'https://data.ny.gov/d/55xf-9jat',
        url: 'https://data.ny.gov/api/v3/views/55xf-9jat/export.csv',
        holds: 'Active New York registered retail tobacco and vapor dealers (~22.7k convenience stores, markets, and shops)',
        terms: {
          licence: NO_LABEL,
          read_on: '2026-12-27',
          note: "State of New York open-data portal, no licence label. Covered by the founder's sign-off of 2026-12-27 (REGISTRY_SIGN_OFF).",
        },
      },
    },
    terms_verified: Boolean(REGISTRY_SIGN_OFF.signed_on),
    legal_check: true,
  },

  ny_cannabis: {
    label: 'New York Office of Cannabis Management',
    kind: 'liquor_licence',
    publisher: 'New York State Office of Cannabis Management',
    wave: 2,
    cadence: 'monthly',
    national: false,
    state: 'NY',
    fetch: 'download',
    files: {
      active: {
        dataset: 'data.ny.gov/jskf-tt3q',
        page: 'https://data.ny.gov/d/jskf-tt3q',
        url: 'https://data.ny.gov/api/v3/views/jskf-tt3q/export.csv',
        holds: 'Active New York Office of Cannabis Management licenses; primary contact names go to private_people only',
        terms: {
          licence: NO_LABEL,
          read_on: '2026-12-27',
          note: "State of New York open-data portal, no licence label. Covered by the founder's sign-off of 2026-12-27 (REGISTRY_SIGN_OFF).",
        },
      },
    },
    terms_verified: Boolean(REGISTRY_SIGN_OFF.signed_on),
    legal_check: true,
  },

  dc_alcohol: {
    label: 'DC Alcohol Beverage & Cannabis Administration',
    kind: 'liquor_licence',
    publisher: 'District of Columbia Alcoholic Beverage and Cannabis Administration',
    wave: 2,
    cadence: 'monthly',
    national: false,
    state: 'DC',
    fetch: 'download',
    files: {
      active: {
        dataset: 'opendata.dc.gov/alcohol-license-locations',
        page: 'https://opendata.dc.gov/pages/terms-of-use',
        url: 'https://maps2.dcgis.dc.gov/dcgis/rest/services/DCGIS_DATA/Business_Licensing_and_Grants_WebMercator/FeatureServer/5/query',
        holds: 'Active DC alcohol license locations (~2.3k restaurants, bars, hotels, and stores)',
        terms: { licence: CC0, link: 'https://creativecommons.org/publicdomain/zero/1.0/', read_on: '2026-12-27' },
      },
    },
    terms_verified: true,
    legal_check: false,
    // Kept off: clubs, caterers, vessels, arenas, internet sellers, makers, wholesalers, bed and breakfasts.
    publishable_pin: {
      nearby: {
        Restaurant: 'restaurant', Tavern: 'bar', Nightclub: 'nightclub', Hotel: 'hotel', 'Retail - Liquor Store': 'liquor_store',
        'Retail-Liquor Store': 'liquor_store', 'Retail - Full Service Grocery': 'grocery_store', 'Retail - Grocery': 'grocery_store',
      },
      same_address: { 'Retail - Class B': 'store' },
    },
  },

  moco_alcohol: {
    label: 'Montgomery County Alcohol Beverage Services',
    kind: 'liquor_licence',
    publisher: 'Montgomery County, MD Alcohol Beverage Services',
    wave: 2,
    cadence: 'monthly',
    national: false,
    state: 'MD',
    fetch: 'download',
    files: {
      active: {
        dataset: 'data.montgomerycountymd.gov/c6rw-fazn',
        page: 'https://data.montgomerycountymd.gov/d/c6rw-fazn',
        url: 'https://data.montgomerycountymd.gov/api/v3/views/c6rw-fazn/export.csv',
        holds: 'Active Montgomery County, MD alcohol licensees (~1.1k restaurants, bars, and stores)',
        terms: { licence: PUBLIC_DOMAIN, read_on: '2026-12-27' },
      },
    },
    terms_verified: true,
    legal_check: false,
  },

  detroit_biz: {
    label: 'City of Detroit',
    kind: 'registration',
    publisher: 'City of Detroit Buildings, Safety Engineering, and Environmental Department',
    wave: 2,
    cadence: 'monthly',
    national: false,
    state: 'MI',
    fetch: 'download',
    files: {
      active: {
        dataset: 'data.detroitmi.gov/bseed-active-business-licenses',
        page: 'https://data.detroitmi.gov/',
        url: 'https://services2.arcgis.com/qvkbeam7Wirps6zC/arcgis/rest/services/bseed_active_business_licenses/FeatureServer/0/query',
        holds: 'Active City of Detroit BSEED business licenses (~1.4k commercial storefronts)',
        terms: {
          licence: NO_LABEL,
          read_on: '2026-12-27',
          note: "City of Detroit Open Data portal, no licence label. Covered by the founder's sign-off of 2026-12-27 (REGISTRY_SIGN_OFF).",
        },
      },
    },
    terms_verified: Boolean(REGISTRY_SIGN_OFF.signed_on),
    legal_check: true,
  },

  // ── Added December 28, 2026, after a review of what the earlier waves left out (sources/additionalRegistries.js) ───────
  dol_5500: {
    label: 'U.S. Department of Labor',
    kind: 'registration',
    publisher: 'U.S. Department of Labor, Employee Benefits Security Administration',
    wave: 2,
    cadence: 'monthly',
    national: true,
    fetch: 'download',
    files: {
      filings: {
        page: 'https://www.dol.gov/agencies/ebsa/about-ebsa/our-activities/public-disclosure/foia/form-5500-datasets',
        url: 'https://askebsa.dol.gov/FOIA%20Files',
        holds: 'Employers with a benefit plan (Form 5500 and 5500-SF, the last three plan years): name, address, phone, EIN, industry. The person who signed is never read',
        terms: { licence: FEDERAL_WORK, read_on: '2026-12-28' },
      },
    },
    terms_verified: true,
    legal_check: false,
  },

  irs_ptin: {
    label: 'IRS tax preparers',
    kind: 'registration',
    publisher: 'Internal Revenue Service (PTIN holders, released under FOIA)',
    wave: 2,
    cadence: 'monthly',
    national: true,
    fetch: 'download',
    files: {
      holders: {
        page: 'https://www.irs.gov/tax-professionals/ptin-information-and-the-freedom-of-information-act',
        url: 'https://www.irs.gov/pub/foia/foia-extract-consolidated.zip',
        holds: 'Tax preparers\' firms: name, address, phone, website. A preparer\'s own name only tells whether the firm is a person; it is not kept',
        terms: { licence: FEDERAL_WORK, read_on: '2026-12-28' },
      },
    },
    terms_verified: true,
    legal_check: false,
  },

  va_sos: {
    label: 'Virginia State Corporation Commission',
    kind: 'registration',
    publisher: 'Virginia State Corporation Commission',
    wave: 2,
    cadence: 'quarterly',
    national: false,
    state: 'VA',
    fetch: 'download',
    files: {
      llc: {
        dataset: 'data.virginia.gov/llc-limited-liability-company',
        page: 'https://data.virginia.gov/dataset/cdb25eb3-b177-42c6-97e9-be2b170fd778',
        url: 'https://data.virginia.gov/dataset/cdb25eb3-b177-42c6-97e9-be2b170fd778/resource/6d55efe1-1784-414a-a38e-ce1f6b4be5fe/download/llc.csv',
        as_of: '2024-12-02',
        holds: 'Virginia LLCs (~389,000 active) as of December 2, 2024, the newest the state has published. Registered agents are not read',
        terms: {
          licence: NO_LABEL,
          read_on: '2026-12-28',
          note: 'No licence shown; the State Corporation Commission\'s own files on the state\'s open data portal. Added at the founder\'s request of 2026-12-28, under the sign-off of 2026-12-27 (REGISTRY_SIGN_OFF).',
        },
      },
      corporation: {
        dataset: 'data.virginia.gov/corporation',
        page: 'https://data.virginia.gov/dataset/3c73d9b4-a544-4cd5-a25f-f522d32815f1',
        url: 'https://data.virginia.gov/datastore/dump/9d79f14f-86cd-4ce2-b2da-2df005958e0d',
        as_of: '2024-11-14',
        holds: 'Virginia corporations (~209,000 active, those of other states included) as of November 14, 2024',
        terms: {
          licence: NO_LABEL,
          read_on: '2026-12-28',
          note: 'No licence shown; the State Corporation Commission\'s own files on the state\'s open data portal. Added at the founder\'s request of 2026-12-28, under the sign-off of 2026-12-27 (REGISTRY_SIGN_OFF).',
        },
      },
    },
    terms_verified: Boolean(REGISTRY_SIGN_OFF.signed_on),
    legal_check: true,
  },

  va_dpor: {
    label: 'Virginia DPOR',
    kind: 'contractor_licence',
    publisher: 'Virginia Department of Professional and Occupational Regulation',
    wave: 2,
    cadence: 'monthly',
    national: false,
    state: 'VA',
    fetch: 'download',
    files: {
      current: {
        page: 'https://www.dpor.virginia.gov/RegulantLists',
        url: 'https://www.dpor.virginia.gov/RegulantLists',
        holds: 'Current licences by board: contractors, salons, real estate and design firms (~88,000 with a business name) and people. The email column is never kept',
        terms: {
          licence: NO_LABEL,
          read_on: '2026-12-28',
          note: 'No licence shown; the page offers the lists "free of charge in electronic format". Added at the founder\'s request of 2026-12-28, under the sign-off of 2026-12-27 (REGISTRY_SIGN_OFF).',
        },
      },
    },
    terms_verified: Boolean(REGISTRY_SIGN_OFF.signed_on),
    legal_check: true,
  },

  ca_abc: {
    label: 'California ABC',
    kind: 'liquor_licence',
    publisher: 'California Department of Alcoholic Beverage Control',
    wave: 2,
    cadence: 'monthly',
    national: false,
    state: 'CA',
    fetch: 'download',
    files: {
      licences: {
        page: 'https://www.abc.ca.gov/licensing/licensing-reports/',
        url: 'https://www.abc.ca.gov/wp-content/uploads/DailyExport-CSV.zip',
        holds: 'Active California alcohol licences (~55,000 places) with trade name, type and premises address',
        terms: {
          licence: NO_LABEL,
          read_on: '2026-12-28',
          note: 'No licence shown; the daily export the department offers for download. Added at the founder\'s request of 2026-12-28, under the sign-off of 2026-12-27 (REGISTRY_SIGN_OFF).',
        },
      },
    },
    terms_verified: Boolean(REGISTRY_SIGN_OFF.signed_on),
    legal_check: true,
    // By licence type. Kept off: clubs, makers, importers, wholesalers, shippers, bed and breakfasts and seasonal licences.
    publishable_pin: {
      nearby: { 41: 'restaurant', 47: 'restaurant', 87: 'restaurant', 42: 'bar', 48: 'bar', 61: 'bar', 40: 'bar', 75: 'brewpub' },
      same_address: { 20: 'store', 21: 'store' },
    },
  },

  ca_cslb: {
    label: 'California CSLB',
    kind: 'contractor_licence',
    publisher: 'California Contractors State License Board',
    wave: 2,
    cadence: 'monthly',
    national: false,
    state: 'CA',
    fetch: 'download',
    files: {
      master: {
        page: 'https://www.cslb.ca.gov/OnlineServices/DataPortal/ContractorList',
        url: 'https://www.cslb.ca.gov/OnlineServices/DataPortal/ContractorList',
        holds: 'License master: contractors whose licence is current, with business name, address, phone, classes and dates',
        terms: {
          licence: NO_LABEL,
          read_on: '2026-12-28',
          note: 'No licence shown; the public data portal, "no charge for this service". Added at the founder\'s request of 2026-12-28, under the sign-off of 2026-12-27 (REGISTRY_SIGN_OFF).',
        },
      },
    },
    terms_verified: Boolean(REGISTRY_SIGN_OFF.signed_on),
    legal_check: true,
  },

  longbeach_biz: {
    label: 'City of Long Beach',
    kind: 'registration',
    publisher: 'City of Long Beach Financial Management',
    wave: 2,
    cadence: 'monthly',
    national: false,
    state: 'CA',
    fetch: 'download',
    files: {
      active: {
        dataset: 'maps.longbeach.gov Business Licenses Public View',
        page: 'https://maps.longbeach.gov/',
        url: 'https://services6.arcgis.com/yCArG7wGXGyWLqav/arcgis/rest/services/Business_Licenses_Public_View/FeatureServer/0/query',
        holds: 'Active Long Beach business licences of businesses in the city, without landlords and cell sites',
        terms: {
          licence: 'City of Long Beach terms of use: a licence to copy, publish, adapt and exploit the data, commercially too',
          link: 'https://maps.longbeach.gov/pages/termsofuse',
          read_on: '2026-12-28',
        },
      },
    },
    terms_verified: true,
    legal_check: false,
    // Kept off: everything that isn't a restaurant or a food shop, since many are held at home or for work done elsewhere.
    publishable_pin: {
      nearby: {
        'Restaurant & Ready to Eat Foods': 'food_and_drink', 'Restaurant & Ready to Eat Foods with Alcohol': 'restaurant_or_bar',
        'Food Retail Store': 'grocery_store', 'Food Retail Store w/ Alcohol': 'grocery_store',
      },
    },
  },

  sacramento_biz: {
    label: 'City of Sacramento',
    kind: 'registration',
    publisher: 'City of Sacramento Revenue Division',
    wave: 2,
    cadence: 'monthly',
    national: false,
    state: 'CA',
    fetch: 'download',
    files: {
      active: {
        dataset: 'data.cityofsacramento.org Business Operation Tax Information',
        page: 'https://data.cityofsacramento.org/',
        url: 'https://services5.arcgis.com/54falWtcpty3V47Z/arcgis/rest/services/account_data_with_header_NEW/FeatureServer/0/query',
        holds: 'Active Sacramento business operation tax accounts, without landlords. The owner\'s name is never asked for',
        terms: {
          licence: NO_LABEL,
          read_on: '2026-12-28',
          note: 'Subject to the city\'s Open Data Policy, for informational purposes; no licence label. Added at the founder\'s request of 2026-12-28, under the sign-off of 2026-12-27 (REGISTRY_SIGN_OFF).',
        },
      },
    },
    terms_verified: Boolean(REGISTRY_SIGN_OFF.signed_on),
    legal_check: true,
  },

  anaheim_biz: {
    label: 'City of Anaheim',
    kind: 'registration',
    publisher: 'City of Anaheim',
    wave: 2,
    cadence: 'monthly',
    national: false,
    state: 'CA',
    fetch: 'download',
    files: {
      active: {
        dataset: 'data-anaheim.opendata.arcgis.com Business Licenses',
        page: 'https://data-anaheim.opendata.arcgis.com/',
        url: 'https://services3.arcgis.com/hPs600I3X0RTaaaq/arcgis/rest/services/Business_Licenses/FeatureServer/0/query',
        holds: 'Active Anaheim business licences (~18,000). The city has taken home addresses out (AB 2184); the owner\'s name is never asked for',
        terms: {
          licence: NO_LABEL,
          read_on: '2026-12-28',
          note: 'City of Anaheim open data, no licence label. Added at the founder\'s request of 2026-12-28, under the sign-off of 2026-12-27 (REGISTRY_SIGN_OFF).',
        },
      },
    },
    terms_verified: Boolean(REGISTRY_SIGN_OFF.signed_on),
    legal_check: true,
  },

  ia_sos: {
    label: 'Iowa Secretary of State',
    kind: 'registration',
    publisher: 'Iowa Secretary of State',
    wave: 2,
    cadence: 'monthly',
    national: false,
    state: 'IA',
    fetch: 'download',
    files: {
      active: {
        dataset: 'data.iowa.gov, asset 554 (Active Iowa Business Entities)',
        page: 'https://data.iowa.gov/catalog/dataset/554',
        url: 'https://data.iowa.gov/api/dataset-download?path=datasets%2F554%2Frows.csv',
        holds: 'Active Iowa companies (~354,000, ~290,000 of them with their office in Iowa) with type, date and home office. Registered agents are not read',
        terms: { licence: 'Creative Commons Attribution 4.0', link: 'https://creativecommons.org/licenses/by/4.0/', read_on: '2026-12-28', note: 'Credited on /about/data-sources' },
      },
    },
    terms_verified: true,
    legal_check: false,
  },

  il_sos: {
    label: 'Illinois Secretary of State',
    kind: 'registration',
    publisher: 'Illinois Secretary of State, Department of Business Services',
    wave: 2,
    cadence: 'monthly',
    national: false,
    state: 'IL',
    // The page forbids automated queries, so nothing here may fetch it: a person downloads the four files.
    fetch: 'manual',
    files: {
      companies: {
        page: 'https://www.ilsos.gov/data/bus-serv-home.html',
        holds: "Illinois corporations (name, type, date) and LLCs (also the address of the records office). Officers, managers and agents are not read",
        terms: {
          licence: 'No licence shown; public data sets under the Business Data Transparency Act (P.A. 102-0049), "for informational purposes only"',
          link: 'https://www.ilsos.gov/data/bus-serv-home.html',
          read_on: '2026-12-28',
          note: "Automated queries to the site are prohibited. Added at the founder's request of 2026-12-28, under the sign-off of 2026-12-27 (REGISTRY_SIGN_OFF).",
        },
      },
    },
    terms_verified: Boolean(REGISTRY_SIGN_OFF.signed_on),
    legal_check: true,
  },

  sec_companies: {
    label: 'SEC company filings',
    kind: 'registration',
    publisher: 'U.S. Securities and Exchange Commission',
    wave: 2,
    cadence: 'quarterly',
    national: true,
    fetch: 'download',
    files: {
      companies: {
        page: 'https://www.sec.gov/data-research/sec-markets-data/financial-statement-data-sets',
        holds: 'Companies listed on Nasdaq, NYSE and Cboe with the business address, phone and EIN of their last filing. Kept in the '
          + 'repository (backend/data/known-companies.ndjson) with names and websites from Wikidata (CC0)',
        terms: { licence: FEDERAL_WORK, read_on: '2026-12-28' },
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
    + 'the L&I, LCB, Seattle and Tacoma files carry local WA registrations and UBIs where available' },
  { name: 'Alaska Corporations bulk CSV', reason: 'Protected by DataDome anti-bot challenge (HTTP 403); never bypassed (replaced by public GIS MapServer ak_biz)' },
  { name: 'Philadelphia commercial activity licences', reason: 'An "active" licence never expires (two thirds of 533,000 are from before 2015), over half are people, and the address column is empty' },
  { name: 'Orlando business tax receipts', reason: 'The city\'s terms forbid deriving addresses from the data' },
  { name: 'Broward County business registry', reason: 'Most of its "active" rows are from 2009 to 2022, and the layer stops at 80,000 rows' },
  { name: 'Illinois professional licences (IDFPR)', reason: 'Open Database License: share-alike, which the catalog keeps out; about 54,000 active businesses' },
  { name: 'EPA facilities (FRS, ECHO)', reason: 'Permits and monitoring sites rather than businesses: construction sites, storm drains, mines. ECHO marks 1.68 million as active, but by their permit' },
  { name: 'Other paid state bulk registries', reason: 'Skipped by the plan ("paid bulk registries are skipped"); '
    + 'each needs the founder\'s approval to buy' },
];

/**
 * What the founder's legal check before production covers (plan §8), for the sources listed here. All listed sources
 * without an explicit open-data licence label now have founder sign-off recorded beside them.
 */
const LEGAL_CHECK = [
  { source: 'wa_lni_contractor', file: 'bond', why: 'data.wa.gov shows no licence label on bzff-4fmt; treated like its public-domain sister files' },
  { source: 'or_sos', file: 'active', why: 'data.oregon.gov shows no licence label on tckn-sxa6; signed off by the founder on 2026-12-27' },
  { source: 'ny_dos', file: 'active', why: 'data.ny.gov shows no licence label on n9v6-gdp6; signed off by the founder on 2026-12-27' },
  { source: 'wa_del_childcare', file: 'providers', why: 'data.wa.gov shows no licence label on was8-3ni8; signed off by the founder on 2026-12-27' },
  { source: 'fl_sunbiz', file: 'quarterly_corporate', why: 'Offered "for informational purposes" only, through a public SFTP login; signed off by the founder on 2026-12-27' },
  { source: 'clark_food', file: 'sites', why: 'The county shows no licence label; signed off by the founder on 2026-12-21' },
  { source: 'or_olcc_liquor', file: 'licences', why: 'data.oregon.gov shows no licence label on srxe-qkm2; signed off by the founder on 2026-12-21' },
  { source: 'tx_tdlr', file: 'active', why: 'data.texas.gov shows no licence label on 7358-krk7; signed off by the founder on 2026-12-27' },
  { source: 'tx_insurance', file: 'active', why: 'data.texas.gov shows no licence label on 3yqc-fcdt; signed off by the founder on 2026-12-27' },
  { source: 'fl_dbpr', file: 'construction', why: 'Florida Sunshine Law public-record extracts have no licence label; signed off by the founder on 2026-12-27' },
  { source: 'fl_dbpr_hr', file: 'food', why: 'Florida Sunshine Law DBPR Hotels & Restaurants extracts have no licence label; signed off by the founder on 2026-12-27' },
  { source: 'ak_biz', file: 'active', why: 'Alaska DCCED public GIS map service shows no licence label; signed off by the founder on 2026-12-27' },
  { source: 'chicago_biz', file: 'active', why: 'City of Chicago Terms of Use require displaying its verbatim disclaimer (added to /about/data-sources); signed off by the founder on 2026-12-27' },
  { source: 'chicago_food', file: 'inspections', why: 'City of Chicago Terms of Use require displaying its verbatim disclaimer (added to /about/data-sources); signed off by the founder on 2026-12-27' },
  { source: 'ny_liquor', file: 'active', why: 'data.ny.gov shows no licence label on 9s3h-dpkz; signed off by the founder on 2026-12-27' },
  { source: 'ny_beauty', file: 'active', why: 'data.ny.gov shows no licence label on y3u4-jbgh; signed off by the founder on 2026-12-27' },
  { source: 'ny_contractors', file: 'active', why: 'data.ny.gov shows no licence label on i4jv-zkey; signed off by the founder on 2026-12-27' },
  { source: 'ny_food_retail', file: 'active', why: 'data.ny.gov shows no licence label on 9a8c-vfzj; signed off by the founder on 2026-12-27' },
  { source: 'ny_food_service', file: 'inspections', why: 'health.data.ny.gov shows no licence label on cnih-y5dw; signed off by the founder on 2026-12-27' },
  { source: 'ny_realestate', file: 'active', why: 'data.ny.gov shows no licence label on yg7h-zjbf; signed off by the founder on 2026-12-27' },
  { source: 'ny_tobacco', file: 'active', why: 'data.ny.gov shows no licence label on 55xf-9jat; signed off by the founder on 2026-12-27' },
  { source: 'ny_cannabis', file: 'active', why: 'data.ny.gov shows no licence label on jskf-tt3q; signed off by the founder on 2026-12-27' },
  { source: 'mo_liquor', file: 'active', why: 'data.mo.gov shows no licence label on yyhn-562y; signed off by the founder on 2026-12-27' },
  { source: 'sd_biz', file: 'active', why: 'data.sandiego.gov shows no licence label on business-listings; signed off by the founder on 2026-12-27' },
  { source: 'berkeley_biz', file: 'active', why: 'data.cityofberkeley.info shows no licence label on rwnf-bu3w; signed off by the founder on 2026-12-27' },
  { source: 'nyc_dcwp', file: 'active', why: 'data.cityofnewyork.us shows no licence label on w7w3-xahh; signed off by the founder on 2026-12-27' },
  { source: 'nyc_food', file: 'inspections', why: 'data.cityofnewyork.us shows no licence label on 43nn-pn8j; signed off by the founder on 2026-12-27' },
  { source: 'tacoma_biz', file: 'active', why: 'City of Tacoma Open Data portal has standard disclaimer only; signed off by the founder on 2026-12-27' },
  { source: 'lasvegas_biz', file: 'active', why: 'City of Las Vegas Open Data portal has standard disclaimer only; signed off by the founder on 2026-12-27' },
  { source: 'tucson_biz', file: 'active', why: 'City of Tucson Open Data portal has standard disclaimer only; signed off by the founder on 2026-12-27' },
  { source: 'philly_biz', file: 'active', why: 'OpenDataPhilly business licenses have no explicit licence label; signed off by the founder on 2026-12-27' },
  { source: 'norfolk_biz', file: 'active', why: 'data.norfolk.gov shows no licence label on dpi6-sct5; signed off by the founder on 2026-12-27' },
  { source: 'pgc_food', file: 'inspections', why: "data.princegeorgescountymd.gov shows no licence label on umjn-t2iz; signed off by the founder on 2026-12-27" },
  { source: 'fairfax_food', file: 'permits', why: 'Fairfax County GIS Open Data has standard disclaimer only; signed off by the founder on 2026-12-27' },
  { source: 'louisville_food', file: 'permits', why: 'Louisville Metro Open Data has standard disclaimer only; signed off by the founder on 2026-12-27' },
  { source: 'detroit_biz', file: 'active', why: 'City of Detroit Open Data portal has no licence label; signed off by the founder on 2026-12-27' },
  { source: 'il_sos', file: 'companies', why: 'The state shows no licence and forbids automated queries, so a person downloads the files; added at the founder\'s request of 2026-12-28' },
  { source: 'anaheim_biz', file: 'active', why: 'The city shows no licence label; added at the founder\'s request of 2026-12-28' },
  { source: 'sacramento_biz', file: 'active', why: 'City open data policy, no licence label; added at the founder\'s request of 2026-12-28' },
  { source: 'ca_cslb', file: 'master', why: 'The board shows no licence; added at the founder\'s request of 2026-12-28' },
  { source: 'ca_abc', file: 'licences', why: 'The department shows no licence; added at the founder\'s request of 2026-12-28' },
  { source: 'va_dpor', file: 'current', why: 'The department shows no licence; added at the founder\'s request of 2026-12-28' },
  { source: 'va_sos', file: 'llc', why: 'data.virginia.gov shows no licence; added at the founder\'s request of 2026-12-28' },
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
 * What a permit may put on the map: { category, proof } for the first of the permit's own types that `publishable_pin`
 * lists (an industry code by its first digits), or null. `types`: the types the publisher gives one permit.
 */
function pinFor(key, types) {
  const allowed = PIN_SIGN_OFF.signed_on && !refusal(key) ? getSource(key).publishable_pin : null;
  if (!allowed) return null;
  const held = types.map((type) => String(type || '').trim()).filter(Boolean);
  for (const proof of PIN_PROOFS) {
    const kinds = Object.entries(allowed[proof] || {}).sort(([a], [b]) => b.length - a.length);
    for (const type of held) {
      const found = kinds.find(([listed]) => listed === type || (/^\d{4,}$/.test(listed) && /^\d+$/.test(type) && type.startsWith(listed)));
      if (found) return { category: found[1], proof };
    }
  }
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
  STOPPED_AFTER_DAYS,
  PIN_SIGN_OFF,
  getSource,
  refusal,
  pinFor,
  scheduledSources,
  scopeFor,
};
