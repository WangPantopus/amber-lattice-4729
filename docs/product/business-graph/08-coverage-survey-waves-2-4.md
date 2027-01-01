# Business Coverage Survey: Waves 2–4 (Source-by-Source)

Prepared December 6, 2026 from live checks of official federal, state, and municipal data portals plus Census 2023 County Business Patterns (`cbp23st.zip`) and Nonemployer Statistics (`nonemp23st.zip`). No owner names, home addresses, or raw downloaded files appear here.

Every source below follows the repository's standing rules:
- **Terms before loading:** every source's licence/terms are read on its own page and recorded in `backend/config/publicRecordSources.js`; anything without a verified licence waits for legal sign-off.
- **Privacy firewall:** owner/officer names are discarded (or kept in `private_people` only for Postgres proofs); individuals (`is_individual = true`) are findable only by exact business/licence number or phone (never by name, never a street, never a map pin); home-like and PO-box addresses never show a street; unclaimed registry-only businesses are not published as pages or drawn on maps until claimed.
- **No prohibited commercial directories:** Google Places (storing forbidden), Yelp (24 h max), ATTOM, and FINRA BrokerCheck (bulk scraping forbidden) are excluded.

---

## Executive summary: where we are after Wave 1 and how we get to 100%

### Measured national baseline progression (Census 2023 = 38,789,150 US businesses)

| Wave | Scope verified | Total listings | Honest live businesses | % of all 38.79M Census businesses | × of 8.36M employers | County median (3,144 counties) | Search file (`catalog.sqlite`) |
| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: |
| **Wave 0** (PR #5761, run `47631273155`) | Whole US (Overture + AllThePlaces) | 17,829,247 | 16,122,863 *(50+DC: 16,104,914)* | **41.5%** *(40.5% ex-practitioners)* | 1.926× | 45.4% | 11.34 GB *(4.28 GB gz)* |
| **Wave 1** (PRs #5762 & #5763, run `47649904517`) | Whole US (+ 9 terms-verified registries: IRS, NPPES, FMCSA, CO/CT SOS, WA L&I/DOH/LCB, OR CCB) | 31,693,199 | **24,257,078** *(50+DC: 24,194,513; 16.03M place + 8.22M reg-only; 1.29M tied; +5.56M ind. credentials)* | **62.4%** *(+20.9 pts; 60.6% ex-practitioners)* | **2.894×** | **66.9%** | **13.75 GB** *(5.33 GB gz)* |

Census 2023 counts **38,789,150** US businesses:
- **8,361,342** employer establishments (County Business Patterns 2023)
- **30,427,808** nonemployer firms (Nonemployer Statistics 2023): **4,143,466** registered legal entities (2,273,750 partnerships + 1,409,941 S-corps + 459,775 C-corps) + **26,284,342** individual sole proprietors (many of which are single-member LLCs disregarded for tax purposes).

**Remaining gap after Wave 1:** ~14.6M businesses relative to all 38.79M Census firms (of which ~4.5M are ride-hail/delivery drivers, passive real estate landlords, and ag/mining/utilities — leaving **~10M customer-serving US businesses**, overwhelmingly unregistered sole proprietors and entities in the 48 states without bulk SOS yet).

**Three high-impact discoveries beyond the initial handoff list:**
1. **Free Public-Domain State Tax & Corporate Portals replace multi-thousand-dollar SOS fees:**
   - **Texas Comptroller Active Franchise Taxpayers (`data.texas.gov/9cir-efmm`, Public Domain, updated daily): 3,558,069 active entities** with SOS file number, charter date, and status — completely bypassing the $1,750 TX SOS Master Unload.
   - **Texas Comptroller Active Sales Tax Permit Holders (`data.texas.gov/jrea-zgmq`, Public Domain, updated daily): 897,536 active retail/service outlets** with DBA name, street address, and NAICS — covers Texas **sole proprietors** directly.
   - **Pennsylvania Dept. of State (`data.pa.gov/xvd7-5r2c`, Public Domain U.S. Gov, updated Dec 2026): 4,221,176 active registrations.**
2. **Major City Business Tax / License Open-Data Portals cover sole proprietors in no-SOS-bulk states:**
   - **Los Angeles (`data.lacity.org/6rrh-rzua`, CC0 1.0 Public Domain): 634,397 active businesses** (including sole proprietors, DBA, NAICS) — directly fills California's no-SOS-bulk gap in the largest US county.
   - **San Francisco (`data.sfgov.org/g8m3-pdis`, ODC PDDL): 370,479 registered locations.**
   - Plus **Chicago** (`data.cityofchicago.org/uupf-x98q`), **NYC** (`data.cityofnewyork.us/w7w3-xahh`), **Seattle** (SLIM), **Philadelphia** (OpenDataPhilly L&I), **Denver**, **Austin**, **DC**.
3. **Storage & architecture reality (the 14 GB search-file ceiling):**
   - Wave 1's national `catalog.sqlite` landed at **13.75 GB** — fitting two files during hourly swap inside the 30 GB EBS volume, with **only ~0.25 GB left**. Adding Wave 2's 10M–25M+ additional registry rows or Wave 3's Foursquare Open Source Places requires either (a) splitting registry-only records into a second read-only SQLite file (`registries.sqlite`) and resizing the API volume from 30 GB to 80 GB gp3 (~$4/mo extra) or (b) aggressively pruning rows to stay under 14 GB. Option (a) keeps query latency under 10 ms with zero Postgres bloat.

---

## Wave 2 — Registries, Trade Licences, DBAs, and Federal Lists

### 2A. State Company Registries (45 remaining states + DC)

We already have loaders for 5 states (`co_sos` and `ct_sos` terms-verified in Wave 1; `or_sos`, `ny_dos`, and `fl_sunbiz` awaiting founder legal check; WA has no SOS bulk file). Below is the complete 45-state + DC landscape, grouped by cost and access model.

**How SOS records tie to businesses:** `state_entity_id` (within state), exact street + name (commercial addresses only; registered-agent addresses are flagged and never used to collapse unrelated companies), and phone where present. Refresh cadence: monthly (or quarterly for manual/paid files).

#### Tier 1 — Free Bulk / Open Data (implement first once approved)

| State / Source | Portal / Endpoint | Terms / Licence (read Dec 2026) | Size / Rows | Refresh | Tie Key | Cost |
| --- | --- | --- | --- | --- | --- | --- |
| **PA** (`pa_dos`) | `data.pa.gov/xvd7-5r2c` (SODA3 `export.csv`) | **Public Domain U.S. Government** | **4,221,176** rows (active) | Weekly/Monthly | PA filing #, street+name | **$0** |
| **TX** (`tx_franchise`) | `data.texas.gov/9cir-efmm` (TX Comptroller Franchise Tax) | **Public Domain** | **3,558,069** active entities | Daily | TX taxpayer # + **SOS file #**, street+name | **$0** (replaces $1,750 TX SOS) |
| **TX** (`tx_sales_tax`) | `data.texas.gov/jrea-zgmq` (TX Active Sales Tax Permits) | **Public Domain** | **897,536** active outlets (incl. sole props + DBAs + NAICS) | Daily | TX taxpayer # + outlet #, street+name | **$0** |
| **DC** (`dc_dlcp`) | `opendata.dc.gov` Corporate Registration | Open Data DC (CC0 / permissive; verify dataset page) | ~180k–250k active | Daily/Monthly | DC file #, street+name | **$0** |
| **AK** (`ak_cbpl`) | `commerce.alaska.gov/cbp/DataDownload/CorporationsDownload.CSV` | Public state download (verify terms; note HTTP 403 to default Python UA — check browser/robots policy) | ~120k+ (~35 MB CSV) | Weekly/Monthly | AK entity #, street+name | **$0** |
| **IA** (`ia_sos`) | State open data / Data.gov "Active Iowa Business Entities" | Public state download (verify URL — old `data.iowa.gov/ez5t-3qay` 404'd; locate current Data.gov mirror) | ~250k–350k | Monthly | IA entity #, street+name | **$0** |
| **VT** (`vt_sos`) | Vermont SOS Business Services bulk register | Public state download (verify terms) | ~100k | Monthly | VT business ID, street+name | **$0** |
| **MS** (`ms_sos`) | Mississippi SOS Business Search export | Free online export (capped at 300k/export); full custom pull $50/hr | ~250k–400k | Monthly | MS business ID, street+name | **$0** (or ~$50 custom) |
| *Already coded (awaiting legal sign-off)* | `or_sos` (`tckn-sxa6`), `ny_dos` (`n9v6-gdp6`), `fl_sunbiz` (SFTP) | No licence label shown (`ny_dos`/`or_sos`); "for informational purposes" (`fl_sunbiz`) | ~5.5M+ combined (OR ~600k, NY ~2.5M+, FL ~2.5M+) | Weekly/Monthly/Quarterly | State entity ID, street+name | **$0** (legal review only) |

#### Tier 2 — Low-Cost Paid Bulk ($25–$500 one-time / per pull)

| State | Portal / Program | Terms / Restrictions | Est. Active Entities | Cost |
| --- | --- | --- | --- | --- |
| **MN** | MN SOS MBLS Bulk Data (ZIP CSV) | Commercial use explicitly priced; non-commercial free | ~650k | **$30** active CSV ($100 snapshot) |
| **WI** | WI DFI Corporate Database Dump (ShareFile `.txt`) | Public record; monthly new filings email feed | ~500k | **~$40–$50** dump + **$5/mo** new filings |
| **OH** | OH SOS Form 200 Business Data (FTP) | Commercial order form, secure FTP | ~1.1M | **$62.50** one-time dump (custom sub) |
| **NV** | NV SOS Data Reporting Tool (FTP/link) | Public commercial purchase | ~550k | **$125** full dump ($500/mo unlimited) |
| **KS** | Kansas INK / eGov Business DB | Commercial purchase | ~250k | **$200** entire DB ($150 subset) |
| **RI** | RI Dept. of State Bulk Databases | Commercial purchase (SFTP daily $3,600/yr) | ~110k | **$250** active corp (**$500** trade names) |
| **TN** | TN SOS TNCaB Business Entity DB | Self-serve commercial download | ~550k | Paid self-serve (verify current TNCaB checkout price, ~$100–$300) |

*Total for all 7 Tier 2 states (quarterly or semi-annual refresh): **~$800–$1,000 one-time** for ~3.7M entities.*

#### Tier 3 — High-Cost Paid Bulk ($500–$12,000/yr)

| State | Pricing | Notes |
| --- | --- | --- |
| **GA** | $500–$1,000 one-time ($5,000/yr weekly + $100 setup) | Secure FTP, tab-delimited |
| **NE** | $800 full dump ($4,200 / 6-mo monthly updates) | Nebraska.gov FTP |
| **AZ** | $1,000 ACC full corporate/LLC DB ($75 partial) | Commercial intent declaration under A.R.S. § 39-121.03 |
| **SD** | $1,500 initial + $250 weekly / $750 monthly | SD SOS DB purchase |
| **TX SOS** | $1,350–$1,750 Master Unload | **Skip — replaced by free Public Domain TX Comptroller `9cir-efmm`!** |
| **MT** | ~$1,000/mo (SIMS / UCC subscription; custom quote for corp) | Montana SOS |
| **IN** | ~$9,500 full file | Already in `SKIPPED` |
| **WY** | $850/mo ($10,200/yr) | WyoBiz subscription |
| **SC** | Up to $12,000/yr | Tyler SC ACH contract |
| **WV** | Up to $12,000/yr (or $25 + $0.05/record) | WV.gov monthly account |
| **KY** | $2,000/mo commercial | Kentucky.gov subscriber agreement |

#### Tier 4 — Per-Record / Custom PRA / No Bulk Download (20 states)

- **No bulk download / legally restricted:** **CA** (no self-serve bulk; BizFile API / PRA), **DE** (no bulk; $10+ per lookup; scraping barred), **IL** (bulk extraction barred by computer-tampering statute), **MA** (no bulk/API), **WA** (no SOS bulk), **AL** (no bulk).
- **Per-record or custom quote / PRA only:** **AR** ($10 + $0.10/rec), **VA** (SCC CIS custom), **NC** (PRA/custom), **MI** (LARA business account/regulated), **NJ** (DORES per-record quote), **MD** (SDAT agency request / `data.maryland.gov` partial), **MO** (agency/PRA), **LA** (geauxBIZ PRA fee schedule), **OK** (custom/partner), **UT** (custom), **ID** (SOSBiz custom), **NM** (IPRA restricted), **HI** (UIPA / Honolulu open data), **ME** (InforME quote), **NH** (RTK/custom), **ND** (FirstStop manual quote).

#### Aggregator benchmark (for Tiers 3 & 4)
- **OpenCorporates**: Unified ~100M US companies across all 50 states + DC. Free/API tiers are **non-commercial / share-alike**; commercial bulk US dump requires a **custom Enterprise contract** (typically low-to-mid five figures/year depending on redistribution rights). Worth getting a quote only if Tier 1 + Tier 2 + city/trade/federal sources still leave unacceptable gaps in CA, IL, MA, VA, NC, MI, NJ, GA, AZ.

---

### 2B. High-Impact Discovery: Major Municipal Active Business Portals (FREE — Covers Sole Proprietors!)

Cities with local business taxes or general business licences register **sole proprietors** who never file with a Secretary of State. Several of the largest US cities publish these as **Public Domain / CC0 / PDDL** open data:

| City / Dataset | Endpoint | Terms / Licence (read Dec 2026) | Verified Rows | Tie Key | Refresh | Cost |
| --- | --- | --- | --- | --- | --- | --- |
| **Los Angeles** Active Businesses | `data.lacity.org/6rrh-rzua` | **CC0 1.0 Public Domain** | **634,397** | LA account #, DBA+street, NAICS | Monthly | **$0** |
| **San Francisco** Registered Locations | `data.sfgov.org/g8m3-pdis` | **ODC PDDL 1.0 (Public Domain)** | **370,479** | SF BAN/LIN, DBA+street, NAICS | Daily/Weekly | **$0** |
| **Chicago** Current Active Licenses | `data.cityofchicago.org/uupf-x98q` | `See Terms of Use` (legal review needed) | ~65k–85k active | Chicago account/site #, DBA+street | Daily | **$0** |
| **NYC** DCWP Issued Licenses | `data.cityofnewyork.us/w7w3-xahh` | No licence label (legal review needed) | ~120k+ | DCWP licence #, DBA+street | Weekly | **$0** |
| **Seattle** Business Licenses (SLIM) | `data.seattle.gov` / Data.gov | Open Data (verify licence on dataset page) | ~100k+ | WA UBI + Seattle ID, DBA+street | Monthly | **$0** |
| **Philadelphia** L&I Business Licenses | OpenDataPhilly CSV | Open Data Philly (verify licence) | ~150k+ | L&I licence #, street+name | Weekly | **$0** |
| **Denver / Austin / Honolulu** | City open data portals | Open data (verify per portal) | ~150k+ combined | City licence #, street+name | Monthly | **$0** |

*Privacy note:* Municipal business tax files frequently include home-based sole proprietors — apply our existing `homeLike` classifier + individual-name detector (`is_individual = true` when no DBA and name matches individual format) so home streets and person names are never exposed publicly.

---

### 2C. Nationwide Trade & Professional Licence Boards

Solo tradespeople (construction 2.92M, personal care/beauty 1.47M, real estate 824k, childcare 752k, repair 597k) are the core customer-serving sole proprietors in Census Nonemployers.

**Tie keys:** state licence number (exact `business_numbers`), phone + name, street + name (commercial shops).
**Privacy rule:** individual licensees (`is_individual = true`) are findable ONLY by licence number or phone — never by name search, never a street, never a map pin (same rule as WA DOH and NPPES type 1; honors state anti-solicitation statutes like WA RCW 42.56.070(8) and CA B&P privacy rules).

| State / Board | Trades Covered | Endpoint / Delivery | Terms / Legal Status | Est. Size | Refresh | Cost |
| --- | --- | --- | --- | --- | --- | --- |
| **TX TDLR** (`tx_tdlr`) | Electricians, HVAC, barbers, cosmetology, towing, auto, massage, etc. | `data.texas.gov/7358-krk7` (SODA3) | No licence label on page (legal check) | **976,150** rows | Monthly | **$0** |
| **CA CSLB** (`ca_cslb`) | General & specialty contractors (+ workers comp/bond!) | `cslb.ca.gov` Public Data Portal CSV/XLS | Free public data (emails omitted by CA law; verify terms) | ~285k active contractors | Monthly | **$0** |
| **CA DCA** (`ca_dca`) | Barbering/Cosmetology, Bureau of Automotive Repair (BAR), Pest Control, Security, etc. | `dca.ca.gov` Public Data Portal / PRA | Free public data (verify terms per board) | ~1M+ licensees | Monthly/Quarterly | **$0** |
| **FL DBPR** (`fl_dbpr`) | Contractors (CILB), Hotels & Restaurants, Cosmetology, Real Estate, Barbers, Community Assoc. | `myfloridalicense.com` Instant Public Records CSVs | Free public records (FL Sunshine Law; verify terms) | ~1.5M+ rows across boards | Weekly | **$0** |
| **NY DOS Licensing** (`ny_dos_lic`) | Appearance Enhancement & Barber Businesses (`y3u4-jbgh`: 32.7k), Individuals (`ucu3-8265`), Real Estate (`yg7h-zjbf`), Liquor (`9s3h-dpkz`: 58.3k) | `data.ny.gov` (SODA3) | No licence label (same NY legal review as `ny_dos`) | ~450k+ combined | Daily/Weekly | **$0** |
| **IL IDFPR** | Barbers, cosmetology, roofers, real estate, health | `idfpr.illinois.gov` / `data.illinois.gov` CSV | Free public data (verify terms) | ~800k+ licensees | Monthly | **$0** |
| **Other 42 states** (AZ ROC, NV NSCB, NC NCLBGC, VA DPOR, MD MHIC, PA AG HIC, NJ DCA, MA HIC, MI LARA, MN DLI, UT DOPL, OH, GA, etc.) | Contractors, electricians, plumbers, cosmetology, real estate, childcare, liquor, auto repair | Mix of Socrata/ArcGIS open data (~20 states free) and board portals/paid lists (~22 states) | Verify per board; many restrict commercial contact | ~8M–12M total (~70% individual credentials, ~30% business/shop licences) | Monthly/Quarterly | Mostly **$0** (some state boards charge $25–$250/list) |

---

### 2D. County Fictitious-Name / DBA Filings (Top 100 Counties Survey)

**Key finding:** County DBA bulk collection has **low ROI compared to state SOS + state sales tax + city business tax portals**:
1. **~25 states register DBAs/trade names at the STATE level** (already included in or beside state SOS files): e.g., AZ, CO, CT, FL, OR, WA, PA, RI, MN, WI, UT, ID, OH, NC (partial), etc.
2. **In county-filed states (CA, NY, IL, TX unincorporated, VA, MI, etc.), county clerks rarely offer free self-serve DBA-only CSVs:**
   - **Los Angeles County, CA (largest US county):** No standalone FBN bulk product; requires custom PRA request. *(Meanwhile, City of LA's `6rrh-rzua` is FREE CC0 with 634k active businesses!)*
   - **Cook County, IL (2nd largest):** No retail bulk FBN dataset; scraping restricted; requires FOIA + programming/media fees. *(Meanwhile, City of Chicago `uupf-x98q` has active business licenses free!)*
   - **Harris County, TX (3rd largest):** Managed via Clerk Bulk Data Sales (`datasales@cco.hctx.net`) on custom/project quote, mixed with personal/property records. *(Meanwhile, TX Comptroller `jrea-zgmq` gives 898k active sales tax outlets with DBA names free & Public Domain!)*
   - **Maricopa County, AZ (4th largest):** Trade names are primarily filed statewide at AZ SOS; county recorder bulk is $0.015/record or $250/day across all recorded instruments (mostly deeds/liens).
   - **Pattern across top 100 counties:** ~10–15 counties publish open-data FBN/DBA CSVs (e.g., San Diego, Santa Clara, Alameda, King County partial); ~85+ require individual FOIA/PRA negotiations or paid recorder feeds ($100–$2,500/county/year).
3. **Recommendation:** Do **not** buy county recorder feeds. Harvest only the ~10–15 large counties that publish free open-data DBA CSVs, and get sole-prop DBAs at scale from **city business tax/license portals + state sales tax permits + Wave 4 product flows**.

---

### 2E. Federal Lists (All 9 in Handoff + 5 High-Impact Additions)

All federal government works are **Public Domain (17 U.S.C. § 105 / CC0)** unless noted otherwise.

| Source | Publisher | Terms / Access | Est. US Size | How It Ties | Refresh | Cost |
| --- | --- | --- | --- | --- | --- | --- |
| **SAM.gov Entity Registration (Public V2)** | GSA | CC0 / US Gov Public Domain; **needs free SAM.gov account / API key** (founder step) | ~650k–800k active entities (~150 MB ZIP) | UEI, CAGE, domain, phone+name, street+name | Monthly | **$0** (free key) |
| **SBA DSBS / Small Business Search** | SBA | US Gov Public Domain; no separate bulk CSV (pulls from SAM.gov + SBA certs) | Subset of SAM.gov (~350k) | Covered by SAM.gov UEI (plus SBA 7a/504 below) | — | **$0** |
| **FDIC BankFind** | FDIC | US Gov Public Domain; **no key needed**, live CSV/JSON API | **4,197** active banks + **77,985** branches | FDIC CERT #, street+name, website | Weekly/Monthly | **$0** |
| **NCUA Call Reports** | NCUA | US Gov Public Domain; free ZIP/CSV | ~4,600 credit unions + ~21k branches | NCUA Charter #, street+name, phone | Quarterly | **$0** |
| **FCC ULS** | FCC | US Gov Public Domain; free weekly pipe-delimited ZIPs (multi-GB full — filter to commercial wireless/broadcast/land-mobile services ONLY; drop amateur/GMRS hobbyists!) | ~400k–600k commercial business licensees | FRN, callsign, street+name | Weekly/Monthly | **$0** |
| **FAA Part 145 Repair Stations** | FAA | US Gov Public Domain; free CSV download | ~4,900 certified repair shops | FAA Certificate #, street+name | Monthly | **$0** |
| **USDA Organic Integrity** | USDA AMS | US Gov Public Domain; free bulk snapshot | ~28,000 US certified organic farms/handlers | NOP ID, street+name, phone, website | Monthly | **$0** |
| **ATF Federal Firearms Licensees (FFL)** | ATF | US Gov Public Domain; monthly FOIA Excel/TXT lists on `atf.gov` (note: eZ Check bulk `.txt` requires a valid 15-digit FFL # — verify public FOIA Excel direct download before coding) | ~75,000 active dealers/gunsmiths/mfg (excl. collectors) | FFL #, DBA+street, phone | Monthly | **$0** |
| **FINRA BrokerCheck** | FINRA | **PROHIBITED FOR BULK** (Terms bar automated scraping/data mining/bulk copying) | — | **DO NOT LOAD** — substitute **SEC IAPD Form ADV** below | — | N/A |
| **SEC IAPD Form ADV** *(addition)* | SEC | US Gov Public Domain; free `.xml.gz` bulk feed on `sec.gov` | ~32,000 investment adviser firms (~15k SEC + ~17k state RIAs) | CRD #, SEC #, phone+name, street+name, website | Monthly | **$0** |
| **USDA SNAP Retailer Locator** *(addition)* | USDA FNS | US Gov Public Domain; free CSV/ZIP | **200,000+** grocery/convenience/markets/farmers markets (with lat/lng!) | Street+name, lat/lng+name | Monthly | **$0** |
| **CMS Provider Data Catalog** *(addition)* | CMS | US Gov Public Domain; free CSVs (`data.cms.gov/provider-data/`) | ~100k+ hospitals, nursing homes, home health, dialysis, DMEPOS, clinics | **Exact NPI** / CCN (enriches Wave 1 NPPES!) | Quarterly/Monthly | **$0** |
| **EPA FRS (Facility Registry Service)** *(addition)* | EPA | US Gov Public Domain; free national/state CSV ZIPs | ~3M+ regulated commercial/industrial facilities (auto body, dry cleaners, gas stations, mfg; has NAICS + lat/lng!) | FRS ID, street+name, lat/lng+name | Monthly | **$0** |
| **TTB Alcohol Permittees** *(addition)* | TTB (Treasury) | US Gov Public Domain (FOIA); weekly CSVs on `ttb.gov` | ~40,000+ breweries, wineries, distilleries, wholesalers | TTB Permit #, DBA+street | Weekly/Monthly | **$0** |
| **SBA 7(a) & 504 FOIA Loans** *(addition)* | SBA | US Gov Public Domain (`data.sba.gov` CSV) | ~1.5M+ active/recent small-business borrowers (NAICS, jobs, street) | Street+name (use as enrichment / tie / opt-in; check status freshness) | Quarterly | **$0** |
| *SBA PPP FOIA (2020–2021)* *(caution)* | SBA | US Gov Public Domain (`data.sba.gov` CSV) | 11.5M loans (~8M sole props <$150k) | **Do NOT publish as live directory rows** (5–6 years stale, high closure rate, sole-prop home addresses); consider only as an optional tie/enrichment signal for existing/claimed records | Static historical | **$0** |

### 2F. State Health-Licence Files
- `wa_doh_health` (already loaded in Wave 1: all rows `is_individual = true`, findable by credential # only).
- Roll out state-by-state free open-data health boards (FL DOH, TX DSHS, CA DCA Breeze, NY Office of the Professions, OR boards) alongside **CMS Provider Data Catalog** (which covers institutional facilities nationwide with exact NPI tie keys).
- **Important counting rule (from Wave 1):** Non-sole-proprietor individual credentials (salaried hospital doctors/nurses) stay findable by credential #/phone but are counted separately as `individual_credentials`, NOT `live_businesses`, so our Census coverage meter remains honest.

---

## Wave 3 — More Places, Richer Detail, and Freshness

| Source / Capability | Terms / Access | Size / Coverage | How It Ties | Refresh | Cost |
| --- | --- | --- | --- | --- | --- |
| **Foursquare Open Source Places** | **Apache 2.0**; reader ALREADY exists (`scripts/business-catalog/sources/foursquare.cjs`). Needs founder's free Places Portal account + GitHub secret **`FSQ_PORTAL_TOKEN`**. | 100M+ global POIs (~15–20M US); only 1.1M of Overture's US rows came from Foursquare, so direct read is a large net gain + adds `date_closed` & `date_refreshed`! | Existing `lib/tie.cjs` (phone+name, street+name, street+brand) | Monthly | **$0** (free token) |
| **AllThePlaces** | CC0; ALREADY in monthly build | 1.29M US chain stores, opening hours for 719k | `atp_link` + `lib/tie.cjs` | Monthly | **$0** |
| **OpenStreetMap (OSM)** | **ODbL 1.0** (share-alike): MUST stay read-time only (`osmHours.js` / venues index), never merged into `catalog.sqlite` | Live hours, wheelchair access, outdoor seating | Read-time distance + name | Live | **$0** |
| **Web Data Commons (`schema.org/LocalBusiness`)** *(addition)* | Common Crawl / WDC open research data (verify per-site facts; respects robots.txt as crawled by Common Crawl) | Millions of US websites' structured JSON-LD (hours, phone, address, logo, social links, price range) | **Exact `website_domain`** (78.5% of catalog listings name a website!) | Annual/Semi-annual (complemented by live `enrich.js` at claim time) | **$0** |
| **County Health Inspections** | Open data per county: King County (`data.kingcounty.gov/r878-4sxa`, Public Domain, daily!), NYC (`43nn-pn8j`, legal check), Chicago (`4ijn-s7e5`, terms check), SF, LA, Austin | ~500k+ food establishments in top 25 metros | Exact street+name / phone+name | Weekly/Monthly | **$0** |
| **OSHA Inspections & DOL WHD Enforcement** | US Gov Public Domain (`enforcedata.dol.gov`, `dol.gov/agencies/whd/data`) | Millions of historical/recent workplace records | Street+name / ZIP; **offered to owner / internal signal only**, never auto-published as bad news | Monthly | **$0** |
| **USAspending Federal Contracts** | US Gov Public Domain (`usaspending.gov/download_center/`) | ~400k+ active federal contractors | Exact UEI (ties to SAM.gov!) | Monthly | **$0** |
| **Freshness & Closed-Marking** | Internal build logic | Combine Overture `operating_status`, Foursquare `date_closed` & `date_refreshed`, registry statuses (`dissolved`, `revoked`, `expired`, `delinquent`, `inactive`), and absence across consecutive active snapshots → set `open_status = 'closed'` instead of deleting (keeps stable `pantopus_id`). | Built into `build.cjs` | Monthly | **$0** |

---

## Wave 4 — The Businesses No Public File Lists (Sole Proprietors)

### Honest Census 2023 decomposition of the 30,427,808 nonemployers

Computed directly from Census 2023 `nonemp23st.txt`:

| Segment | Census 2023 Firms | Can public files find them? | Should Pantopus count them in its local-business target? |
| --- | ---: | --- | --- |
| Registered nonemployer entities (`P` 2.27M + `Z` 1.41M + `C` 0.46M) | **4,143,466** | **Yes** — State SOS + TX Comptroller + federal registries | Yes (mostly LLCs/corps, minus passive real estate holding LLCs) |
| Ride-hail / Taxi drivers (NAICS 4853) | **1,376,397** | No (Schedule C) | **No** — platform gig drivers, not local storefronts/service businesses |
| Couriers / Food & package delivery (NAICS 492) | **1,438,339** | No (Schedule C) | **No** — platform gig drivers |
| Passive real estate lessors / rental LLCs (NAICS 5311) | **1,339,144** | Partially (LLCs in SOS) | **No** — passive landlords, not customer-facing local businesses |
| Ag/Forestry/Mining/Utilities (NAICS 11, 21, 22) | **344,023** | Partially (USDA/EPA) | Mostly no (except local farmstands/landscaping) |
| **Local customer-serving solo businesses** (Construction/trades 2.92M, Cleaning/landscaping/pest 1.80M, Beauty/personal care 1.47M, Health/therapy 1.43M, Other personal/pet/laundry 0.91M, Education/tutoring 0.89M, Trucking/movers 0.88M, Real estate agents 0.82M, Childcare/social 0.75M, Food/catering 0.66M, Auto/home repair 0.60M, Local retail ~1.5M, Local prof/photo/tax/legal ~2.5M) | **~15–17M** | **Partially (~30–40%)** via trade licences (Wave 2C), NPPES/FMCSA (Wave 1), city business tax portals (Wave 2B), and sales tax permits (TX). **Remaining ~10M+ exist ONLY on confidential Schedule C tax returns.** | **YES — this + 8.36M employers = ~23–25M true local US businesses!** |

### Proposed honest target definition
Track **two** transparent numbers in every monthly build report:
1. **All Census US businesses (38.79M)** — zero-spin global ceiling (8.36M employers + 30.43M nonemployers).
2. **Customer-facing US businesses (~24M target)** — 8.36M employer establishments + ~15–16M customer-serving nonemployers (excluding ride-hail/delivery drivers, passive landlords, and holding/royalty entities). **Wave 1–3 public data can realistically cover ~95–100% of employers and ~40–50% of local nonemployers; Wave 4 product flows close the remaining sole-proprietor gap.**

### Proposed Wave 4 product flows (for founder approval — zero changes to working screens or tab bar)
1. **One-minute "List your business" prompts at natural moments** (uses existing `BusinessProfile` + `Find your business` flow, no new tables):
   - **After completing a Gig** (or accepting a repeat Crew Day rebooking): inline completion card *"Offer this to more neighbors? Create your free Pantopus business page in 60 seconds"* — pre-fills name, service area (city/ZIP, never home street), trade category, and hourly/typical price from the Gig.
   - **Inside "Pay a person"**: when a person receives 2+ payments for services, offer *"Upgrade to a Pantopus Business account"* (unlocks branded invoices, public profile, and business verification).
   - **When offering a service in Pulse / hosting a recurring Plan**: optional one-tap *"Create a business profile for this"* entry in the existing sheet/menu (never changing the tab bar or letting businesses start Pulse posts).
2. **Customer-added unclaimed businesses ("My cleaner / handyman isn't listed"):**
   - Customer enters: business/person display name, trade/category, city, and phone number.
   - Creates an **unclaimed, unpublished** draft business stub (never shown on maps, never searchable publicly by name until claimed by the owner!).
   - **Two invitation options (founder decision needed):**
     - **Option A (Recommended — zero TCPA/spam risk, $0 SMS cost):** Pantopus generates a one-tap shareable claim link (`pantopus.com/claim/<token>`) for the customer to text directly to their cleaner/handyman from their own phone (*"I recommended you on Pantopus — tap to claim your page"*). When the sole proprietor opens the link and verifies their phone via Twilio Verify, the page publishes!
     - **Option B (Direct SMS from Pantopus):** Pantopus sends ONE automated SMS invite to the phone number with opt-out (`STOP`). Requires legal review for TCPA consent and incurs Twilio SMS cost.

---

## Plain Questions & Decisions for the Founder

Before implementing paid sources, hosted-service changes, legal flips, or Wave 4 product flows, please decide on the items below:

### A. Hosted services, secrets & legal clearances (blocks Wave 1/3 production & free Wave 2 registries)
1. **Legal sign-off on 4 already-coded free registries** (`or_sos`, `ny_dos`, `fl_sunbiz`, `wa_del_childcare`) + `wa_lni_bond` (and the newly found no-label open-data feeds: TX TDLR `7358-krk7`, NY DOS licensees `y3u4-jbgh`/`9s3h-dpkz`/`yg7h-zjbf`, Chicago `uupf-x98q`, NYC `w7w3-xahh`): OK to treat public-record state/city open-data feeds with no explicit licence label as public domain, or wait for lawyer review?
2. **Free tokens/secrets (GitHub Actions):**
   - Set **`FSQ_PORTAL_TOKEN`** (free Foursquare Places Portal account) so Wave 3 Foursquare Open Source Places runs automatically in the monthly build?
   - Create a free **SAM.gov API key** (`SAM_GOV_API_KEY`) for the monthly federal entity extract (~700k businesses)?
3. **Storage headroom for Wave 2–3 (>14 GB):** Once Wave 2 adds PA (4.2M), TX (4.4M), LA/SF (1.0M), trade boards, and Foursquare, the search data will exceed 14 GB. Do you prefer:
   - **(a) Split into two read-only SQLite files** (`catalog.sqlite` for places + `registries.sqlite` for registry-only records) and upgrade the EC2 API EBS volume from **30 GB to 80 GB gp3** (~$4/mo extra) so hourly swaps have ample headroom? Or
   - **(b) Keep 30 GB** and aggressively prune older/inactive/credential-only rows to stay under 14 GB?
4. **Lawyer read on unclaimed registry-only pages:** Confirmed still holding off on publishing unclaimed registry-only businesses as public pages/map pins until lawyer sign-off (currently Find-your-business-only).

### B. Paid data sources (Wave 2)
5. **Tier 2 low-cost state registries (7 states: MN $30, WI ~$45, OH $62.50, NV $125, KS $200, RI $250, TN ~$150–$300 — ~$900–$1,000 total for ~3.7M entities):** Do you want to purchase these once (or annually), or stick strictly to **$0** free portals first (PA + TX + DC + AK + IA + VT + LA + SF + CA CSLB + FL DBPR + federal lists = ~12M+ new free records)?
6. **Tier 3 expensive states ($500–$12,000/yr each) & Tier 4 no-bulk states (CA, DE, IL, MA, VA, NC, MI, NJ):** Skip direct state purchases and rely on free city/trade/federal feeds + Wave 4, OR ask OpenCorporates for a commercial US bulk quote?
7. **County DBA filings:** Confirm skipping paid county recorder feeds (~$100–$2,500/county) in favor of free open-data city business tax portals + state sales tax permits + Wave 4?

### C. Product & policy decisions (Wave 4 & Coverage Metric)
8. **Honest coverage target definition:** Approve reporting BOTH (a) **All Census US businesses (38.79M)** and (b) **Local customer-serving US businesses (~24M, excluding ride-hail/delivery drivers and passive landlords)**, where "covered" means searchable by name, phone, or business/licence number in Find your business?
9. **One-minute "List your business" triggers (Wave 4):** Approve adding non-intrusive opt-in prompts after completing a Gig, after receiving 2+ Pay-a-person payments, and when offering a service in Pulse / hosting a business Plan (keeping all existing layouts and tab bars intact)?
10. **Customer-added unclaimed businesses by phone:** Approve **Option A** (customer shares a one-tap claim link from their own phone; zero automated texts from Pantopus, unpublished until owner claims), **Option B** (Pantopus sends one automated SMS invite via Twilio), or **Neither** for now?
