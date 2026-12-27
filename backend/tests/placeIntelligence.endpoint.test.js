// ============================================================
// TEST: Place dashboard contract — GET /api/homes/:id/intelligence
// (W0.2). Integration-shaped: hits the real route + service +
// serializer over the in-memory supabaseAdmin mock; the external
// provider services are mocked so each section's status is
// deterministic and no network is touched.
// ============================================================

jest.mock('../services/context/providerOrchestrator', () => ({
  getHubToday: jest.fn(),
  composeDailyBriefing: jest.fn(),
}));
jest.mock('../services/ai/neighborhoodProfileService', () => ({
  getTractMedians: jest.fn(),
  fetchFloodZone: jest.fn(),
  geocodeToTractCached: jest.fn(),
}));
jest.mock('../services/ai/propertyIntelligenceService', () => ({
  getProfile: jest.fn(),
  buildFallbackProfile: (home) => ({
    home_id: home.id,
    county_record: false,
    household_fields: ['year_built', 'sqft', 'bedrooms'],
    year_built: home.year_built,
    sqft: home.sq_ft,
    bedrooms: home.bedrooms,
    bathrooms: home.bathrooms,
    lot_sqft: home.lot_sq_ft,
    property_type: home.home_type,
    estimated_value: null,
    source: 'fallback',
  }),
}));

const express = require('express');
const request = require('supertest');
const { resetTables, seedTable, setRpcMock } = require('./__mocks__/supabaseAdmin');
const { encodeGeohash } = require('../utils/geohash');

const featureFlagService = require('../services/featureFlagService');
const providerOrchestrator = require('../services/context/providerOrchestrator');
const neighborhoodProfileService = require('../services/ai/neighborhoodProfileService');
const propertyIntelligenceService = require('../services/ai/propertyIntelligenceService');
const placeIntelligenceRoutes = require('../routes/placeIntelligence');

const USER = 'place-user-1';
const OTHER = 'place-user-2';
const HOME_ID = '7d0b1c2e-5a4f-4c3b-9e21-0f6a8b9c1d01'; // a Home id is a UUID; the route 400s anything else
const LAT = 45.51;
const LNG = -122.65;
const GEOHASH = encodeGeohash(LAT, LNG, 6);

function buildApp() {
  const app = express();
  app.use(express.json());
  app.use('/api/homes', placeIntelligenceRoutes);
  return app;
}

function seedHome(extra = {}) {
  seedTable('Home', [{
    id: HOME_ID,
    owner_id: USER, // legacy owner ⇒ checkHomePermission grants access
    address: '1421 SE Oak St',
    address2: null,
    city: 'Portland',
    state: 'OR',
    zipcode: '97214',
    map_center_lat: LAT,
    map_center_lng: LNG,
    year_built: 1979,
    sq_ft: 1840,
    bedrooms: 3,
    bathrooms: 2,
    lot_sq_ft: 5200,
    home_type: 'single_family',
    home_status: 'active',
    security_state: 'normal',
    ...extra,
  }]);
}

// Composer contract uses canonical major-unit SQL output. Real SQL grouping,
// currency/date filtering and authority are exercised by the HTTP/SQL driver.
let billSnapshot;
function seedBenchmarks(rows) {
  const offsets = {};
  billSnapshot.peer_months = rows.map(row => {
    const offset = offsets[row.bill_type] = (offsets[row.bill_type] || 2) + 1;
    return { ...row, currency: 'USD', month: `2026-${String(offset).padStart(2, '0')}`,
      avg_amount: row.household_count >= 10 ? row.avg_amount : null,
      median_amount: row.household_count >= 10 ? row.avg_amount : null };
  });
}
function seedOwnMonths(rows) {
  const offsets = {};
  billSnapshot.own_months = rows.map(row => ({ bill_type: row.bill_type, amount: row.amount,
    month: `2026-${String(offsets[row.bill_type] = (offsets[row.bill_type] || 2) + 1).padStart(2, '0')}` }));
}

function defaultHubToday() {
  return {
    fetched_at: '2026-06-07T09:12:00.000Z',
    weather: {
      current_temp_f: 62,
      condition_code: 'clear',
      condition_label: 'Clear',
      high_f: 68,
      low_f: 49,
      precipitation_next_6h: false,
      precipitation_start_at: null,
    },
    aqi: { index: 38, category: 'Good', is_noteworthy: false },
    alerts: [],
  };
}

// The `detail: true` shape — what the providers actually cache and what
// getHubToday now passes through instead of dropping at the block step.
function detailedHubToday() {
  return {
    fetched_at: '2026-06-07T09:12:00.000Z',
    weather: {
      current_temp_f: 62,
      condition_code: 'clear',
      condition_label: 'Clear',
      high_f: 68,
      low_f: 49,
      precipitation_next_6h: false,
      precipitation_start_at: null,
      feels_like_f: 59,
      humidity_pct: 71,
      uv_index: 4,
      dew_point_f: null,
      wind_mph: 6,
      hourly: [
        { datetime_utc: '2026-06-07T10:00:00.000Z', temp_f: 63, condition_code: 'mostly_clear', precip_chance_pct: 5 },
        { datetime_utc: '2026-06-07T11:00:00.000Z', temp_f: 65, condition_code: 'rain', precip_chance_pct: 70 },
        // Dropped: no usable temperature.
        { datetime_utc: '2026-06-07T12:00:00.000Z', temp_f: null, condition_code: 'rain', precip_chance_pct: 80 },
      ],
      daily: [
        { date: '2026-06-07', high_f: 68, low_f: 49, condition_code: 'clear', precip_chance_pct: 10 },
        { date: '2026-06-08', high_f: 71, low_f: 52, condition_code: 'partly', precip_chance_pct: 20 },
        // Dropped: the contract types both bounds as non-null numbers.
        { date: '2026-06-09', high_f: 74, low_f: null, condition_code: 'clear', precip_chance_pct: 0 },
      ],
    },
    aqi: { index: 38, category: 'Good', is_noteworthy: false, dominant_pollutant: 'PM2.5' },
    alerts: [{
      id: 'NWS-1',
      severity: 'severe',
      title: 'Wind Advisory',
      starts_at: '2026-06-07T14:00:00.000Z',
      ends_at: '2026-06-08T02:00:00.000Z',
      headline: 'Wind Advisory issued June 7 at 7:00AM PDT until June 7 at 7:00PM PDT',
      description: 'Southwest winds 20 to 30 mph with gusts up to 45 mph expected.',
      instruction: 'Secure loose outdoor objects and use extra care when driving.',
    }],
  };
}

function defaultTractMedians() {
  return { tract_id: '41051001800', median_year_built: 1985, median_home_value: 498000 };
}

// The flood section asks FEMA for the home's own point.
function defaultFloodZone() {
  return {
    flood_zone: 'X',
    flood_zone_description: 'Zone X — minimal flood risk',
    fetched_at: '2026-06-01T00:00:00.000Z',
  };
}

// Flatten the grouped response into an id → envelope map.
function sectionsById(body) {
  const map = {};
  for (const group of body.groups) {
    for (const section of group.sections) map[section.id] = section;
  }
  return map;
}

// This is an integration-shaped suite: each test exercises the full route +
// service + serializer over the in-memory mocks. Even with every external
// provider mocked, composing all sections runs ~2–5s per test, which sits
// right at Jest's 5s default and flakes on slower CI runners. Give the suite
// generous headroom — this only raises the failure threshold (it can't make a
// passing test fail or change any behavior).
jest.setTimeout(30000);

describe('GET /api/homes/:id/intelligence', () => {
  let app;
  const savedAttomKey = process.env.ATTOM_API_KEY;
  const savedFetch = global.fetch;

  beforeEach(() => {
    resetTables();
    billSnapshot = { ok: true, home_id: HOME_ID, currency: 'USD', calculation_version: 2,
      can_view_finance: true, own_months: [], peer_months: [], available_currencies: [], bill_benchmark_opt_in: false };
    setRpcMock(async name => name === 'get_home_bill_comparison'
      ? { data: billSnapshot, error: null } : { data: null, error: { message: 'Unconfigured RPC' } });
    seedTable('HomeRolePermission', [{ role_base: 'member', permission: 'home.view', allowed: true },
      { role_base: 'lease_resident', permission: 'home.view', allowed: true }]);
    delete process.env.ATTOM_API_KEY; // default: no ATTOM
    providerOrchestrator.getHubToday.mockResolvedValue(defaultHubToday());
    neighborhoodProfileService.getTractMedians.mockResolvedValue(defaultTractMedians());
    neighborhoodProfileService.fetchFloodZone.mockResolvedValue(defaultFloodZone());
    neighborhoodProfileService.geocodeToTractCached.mockResolvedValue({ tractId: '41051001800', stateCode: '41', countyCode: '051' });
    propertyIntelligenceService.getProfile.mockReset();
    // No network (see the header): a provider call the mocks above don't cover
    // fails at once. A real one can hit its 8 s timeout on a slow CI runner,
    // and a timeout cools that section down for the rest of this file, which
    // the Ballot tests (their clock is fixed in the past) see as never ending.
    global.fetch = jest.fn(() => Promise.reject(new Error('no network in this test')));
    app = buildApp();
  });

  afterAll(() => {
    if (savedAttomKey === undefined) delete process.env.ATTOM_API_KEY;
    else process.env.ATTOM_API_KEY = savedAttomKey;
    global.fetch = savedFetch;
  });

  // ── Regression: the Today section used to hardcode `hourly: []`,
  // `daily: []`, `feels_like_f: null` and `dominant_pollutant: null`, and
  // set both the alert headline and description to the alert title —
  // discarding data the providers had already fetched and cached. These
  // assertions fail against that behavior.
  describe('Today section carries the full already-fetched payload', () => {
    beforeEach(() => {
      providerOrchestrator.getHubToday.mockResolvedValue(detailedHubToday());
      seedHome();
    });

    test('fetches the provider payload exactly ONCE per request', async () => {
      // composeToday and composeHeatCold both need it, and both used to call
      // getHubToday themselves. The 2-minute memo does not absorb that: the
      // cache entry is written only after the pipeline completes and the
      // composers run concurrently, so every request made two full provider
      // round-trips.
      await request(app).get(`/api/homes/${HOME_ID}/intelligence`).set('x-test-user-id', USER);
      expect(providerOrchestrator.getHubToday).toHaveBeenCalledTimes(1);
    });

    test('does not fetch the provider payload when no section needs it', async () => {
      await request(app)
        .get(`/api/homes/${HOME_ID}/intelligence?sections=flood`)
        .set('x-test-user-id', USER);
      expect(providerOrchestrator.getHubToday).not.toHaveBeenCalled();
    });

    test('requests the detail payload anchored to the REQUESTED home', async () => {
      await request(app).get(`/api/homes/${HOME_ID}/intelligence?sections=weather`).set('x-test-user-id', USER);
      // atLocation is the fix for the wrong-city bug: the hub payload used
      // to resolve from the viewer's location (custom pin / primary home),
      // which put one city's freeze guidance on another city's dashboard.
      expect(providerOrchestrator.getHubToday).toHaveBeenCalledWith(USER, expect.objectContaining({
        detail: true,
        atLocation: expect.objectContaining({ latitude: 45.51, longitude: -122.65, homeId: HOME_ID }),
      }));
    });

    test('weather carries feels-like plus the hourly and daily forecasts', async () => {
      const res = await request(app).get(`/api/homes/${HOME_ID}/intelligence`).set('x-test-user-id', USER);
      const w = sectionsById(res.body).weather;

      expect(w.status).toBe('ready');
      expect(w.data.feels_like_f).toBe(59);

      // Rows without a usable temperature are dropped, not rendered as gaps.
      expect(w.data.hourly).toEqual([
        { time: '2026-06-07T10:00:00.000Z', temp_f: 63, condition_code: 'partly_cloudy', precip_chance: 5, wind_mph: null },
        { time: '2026-06-07T11:00:00.000Z', temp_f: 65, condition_code: 'rain', precip_chance: 70, wind_mph: null },
      ]);

      // A day missing either bound is dropped — the contract types both as numbers.
      expect(w.data.daily).toEqual([
        { date: '2026-06-07', condition_code: 'clear', high_f: 68, low_f: 49, precip_chance: 10 },
        { date: '2026-06-08', condition_code: 'partly_cloudy', high_f: 71, low_f: 52, precip_chance: 20 },
      ]);
      expect(w.source).toBe('Source unavailable');
      for (const [weatherProvider, alertsProvider, weatherLabel, alertsLabel] of [
        ['WEATHERKIT', 'NOAA', 'Apple WeatherKit', 'National Weather Service'],
        ['OPEN_METEO', 'WEATHERKIT', 'Open-Meteo', 'Apple WeatherKit'],
        ['future_provider', null, 'Source unavailable', 'Source unavailable'],
      ]) {
        providerOrchestrator.getHubToday.mockResolvedValue({
          ...detailedHubToday(),
          meta: { section_providers: { weather: weatherProvider, alerts: alertsProvider } },
        });
        const labeled = await request(app).get(`/api/homes/${HOME_ID}/intelligence?sections=weather,alerts`).set('x-test-user-id', USER);
        expect(labeled.status).toBe(200);
        expect(sectionsById(labeled.body).weather.source).toBe(weatherLabel);
        expect(sectionsById(labeled.body).alerts.source).toBe(alertsLabel);
      }
      providerOrchestrator.getHubToday.mockResolvedValue({
        ...defaultHubToday(),
        meta: { section_providers: { weather: 'OPEN_METEO', alerts: 'NOAA' }, partial_failures: ['alerts'] },
      });
      const unchecked = await request(app).get(`/api/homes/${HOME_ID}/intelligence?sections=alerts`).set('x-test-user-id', USER);
      // A failed alerts check is a retryable error, never an all-clear or "not available here".
      expect(sectionsById(unchecked.body).alerts).toMatchObject({ status: 'error', source: 'Source unavailable', data: null });
    });

    test('air quality names the dominant pollutant as a machine token', async () => {
      const res = await request(app).get(`/api/homes/${HOME_ID}/intelligence`).set('x-test-user-id', USER);
      expect(sectionsById(res.body).air_quality.data.dominant_pollutant).toBe('pm25');
    });

    test('alerts carry the real headline and the description plus instruction', async () => {
      const res = await request(app).get(`/api/homes/${HOME_ID}/intelligence`).set('x-test-user-id', USER);
      const alert = sectionsById(res.body).alerts.data.active[0];

      expect(alert.event).toBe('Wind Advisory');
      // The level is the product's own name (an advisory), not the hazard's CAP severity.
      expect(alert.severity).toBe('advisory');
      expect(alert.headline).toBe('Wind Advisory issued June 7 at 7:00AM PDT until June 7 at 7:00PM PDT');
      expect(alert.headline).not.toBe(alert.event);
      expect(alert.description).toContain('gusts up to 45 mph');
      // The protective-action instruction is the actionable half — kept.
      expect(alert.description).toContain('Secure loose outdoor objects');
    });

    test('degrades to empty arrays when the provider returns no forecast', async () => {
      providerOrchestrator.getHubToday.mockResolvedValue(defaultHubToday());
      const res = await request(app).get(`/api/homes/${HOME_ID}/intelligence`).set('x-test-user-id', USER);
      const w = sectionsById(res.body).weather;

      expect(w.status).toBe('ready');
      expect(w.data.hourly).toEqual([]);
      expect(w.data.daily).toEqual([]);
      expect(w.data.feels_like_f).toBeNull();
      expect(sectionsById(res.body).air_quality.data.dominant_pollutant).toBeNull();
    });
  });

  // Regression: the dashboard used to floor density with its own inline copy
  // of the k-anon logic (k=10) while the audited helper (k=5) had no callers
  // at all. Two implementations of one privacy primitive is itself a leak —
  // the same cell reporting different buckets on two surfaces narrows the
  // count by comparison. These pin the single reconciled floor.
  describe('block density uses one k-anon floor', () => {
    const { K_ANON_MIN, FEW_MAX } = require('../services/place/densityReader');

    async function bucketFor(count) {
      seedHome();
      seedTable('NeighborhoodPreview', [{ geohash: GEOHASH, verified_users_count: count }]);
      const res = await request(app)
        .get(`/api/homes/${HOME_ID}/intelligence?sections=block_density`)
        .set('x-test-user-id', USER);
      return sectionsById(res.body).block_density.data.bucket;
    }

    test('floors everything below the k-anon minimum to "forming"', async () => {
      expect(await bucketFor(1)).toBe('forming');
      expect(await bucketFor(K_ANON_MIN - 1)).toBe('forming');
    });

    test('opens the "few" band exactly at the floor', async () => {
      expect(await bucketFor(K_ANON_MIN)).toBe('few');
      expect(await bucketFor(FEW_MAX)).toBe('few');
    });

    test('reads as "growing" above the band', async () => {
      expect(await bucketFor(FEW_MAX + 1)).toBe('growing');
    });

    test('never returns the raw count', async () => {
      seedHome();
      seedTable('NeighborhoodPreview', [{ geohash: GEOHASH, verified_users_count: 17 }]);
      const res = await request(app)
        .get(`/api/homes/${HOME_ID}/intelligence?sections=block_density`)
        .set('x-test-user-id', USER);
      const data = sectionsById(res.body).block_density.data;
      expect(Object.keys(data).sort()).toEqual(['bucket', 'label']);
      expect(JSON.stringify(data)).not.toContain('17');
    });
  });

  // Regression: bill_type was hardcoded to 'electric' on BOTH the benchmark
  // read and the own-amount read, while the refresh job has always grouped
  // by type — so gas/water/internet benchmarks were computed and ignored.
  describe('bill benchmark picks a bill it can actually compare', () => {
    async function benchmark() {
      const res = await request(app)
        .get(`/api/homes/${HOME_ID}/intelligence?sections=bill_benchmark`)
        .set('x-test-user-id', USER);
      return sectionsById(res.body).bill_benchmark;
    }

    beforeEach(() => seedHome());

    test('surfaces a non-electric benchmark that used to be ignored', async () => {
      seedBenchmarks([
        { bill_type: 'internet', avg_amount: 70.0, household_count: 14 },
        { bill_type: 'internet', avg_amount: 90.0, household_count: 14 },
      ]);

      const s = await benchmark();
      expect(s.status).toBe('ready');
      expect(s.data.utility).toBe('internet');
      expect(s.data.summary).toContain('internet');
    });

    test('prefers the type the resident can be compared on', async () => {
      // Electric has the bigger cohort, but the resident only logs internet —
      // and a comparison is the whole point of the section.
      seedBenchmarks([
        { bill_type: 'electric', avg_amount: 160.0, household_count: 40 },
        { bill_type: 'electric', avg_amount: 200.0, household_count: 40 },
        { bill_type: 'internet', avg_amount: 70.0, household_count: 12 },
        { bill_type: 'internet', avg_amount: 90.0, household_count: 12 },
      ]);
      seedOwnMonths([{ home_id: HOME_ID, bill_type: 'internet', amount: 60.0 }]);

      const s = await benchmark();
      expect(s.data.utility).toBe('internet');
      expect(s.data.your_amount).toBe(60);
      expect(s.data.comparison).toBe('lower');
      expect(s.data.summary).toContain('internet');
    });

    test('falls back to the largest cohort when nothing is comparable', async () => {
      seedBenchmarks([
        { bill_type: 'water', avg_amount: 40.0, household_count: 11 },
        { bill_type: 'electric', avg_amount: 160.0, household_count: 40 },
      ]);

      expect((await benchmark()).data.utility).toBe('electric');
    });

    test('never benchmarks rent or mortgage', async () => {
      // Wildly home-specific: comparing them tells the resident nothing, and
      // rent already has its own section from HUD Fair Market Rents.
      seedBenchmarks([
        { bill_type: 'rent', avg_amount: 2100.0, household_count: 30 },
        { bill_type: 'mortgage', avg_amount: 3200.0, household_count: 30 },
      ]);
      seedOwnMonths([{ home_id: HOME_ID, bill_type: 'rent', amount: 2000.0 }]);

      expect((await benchmark()).status).toBe('unavailable');
    });

    test('still honours the k-anon cohort floor', async () => {
      seedBenchmarks([{ bill_type: 'gas', avg_amount: 50.0, household_count: 4 }]);
      expect((await benchmark()).status).toBe('unavailable');
    });
  });

  test('composes the grouped contract with per-section status', async () => {
    seedTable('CountyRadonZone', [{ county_fips: '53011', zone: 2, county_label: 'Clark County' }]);
    const radon = await require('../services/placeSectionAdapters').composeLeadRadon({ county_fips: '53011', year_built: 1979 });
    expect(radon[0].data).toMatchObject({ radon_zone: 2, county_name: 'Clark County' });
    for (const countyLabel of [null, '', '   ']) {
      seedTable('CountyRadonZone', [{ county_fips: '53011', zone: 2, county_label: countyLabel }]);
      const withoutName = await require('../services/placeSectionAdapters').composeLeadRadon({ county_fips: '53011', year_built: 1979 });
      expect(withoutName[0].data).toMatchObject({ radon_zone: 2, county_name: null });
    }
    seedHome();
    seedTable('NeighborhoodPreview', [{ geohash: GEOHASH, verified_users_count: 12 }]);
    seedBenchmarks([
      { geohash: GEOHASH, bill_type: 'electric', avg_amount: 165.0, household_count: 14 },
      { geohash: GEOHASH, bill_type: 'electric', avg_amount: 210.0, household_count: 14 },
    ]);

    const res = await request(app).get(`/api/homes/${HOME_ID}/intelligence`).set('x-test-user-id', USER);

    expect(res.status).toBe(200);
    expect(res.body.tier).toBe('T3');
    expect(res.body.region_supported).toBe(true);
    expect(typeof res.body.generated_at).toBe('string');
    expect(res.body.place.label).toBe('1421 SE Oak St, Portland');

    const s = sectionsById(res.body);

    // Today — composed from getHubToday.
    expect(s.weather.status).toBe('ready');
    expect(s.weather.data.current_temp_f).toBe(62);
    expect(s.air_quality.status).toBe('ready');
    expect(s.air_quality.data.category).toBe('good');
    // Empty alerts list is still "ready" → renders "No active alerts".
    expect(s.alerts.status).toBe('ready');
    expect(s.alerts.data.active).toEqual([]);

    // Risk & Census — composed from neighborhoodProfileService.
    expect(s.flood.status).toBe('ready');
    expect(s.flood.data.zone).toBe('X');
    expect(s.flood.data.risk_level).toBe('minimal');
    expect(s.census_context.status).toBe('ready');
    expect(s.census_context.data.median_year_built).toBe(1985);

    // Density — bucket only (k-anon: never a count).
    expect(s.block_density.status).toBe('ready');
    expect(s.block_density.data.bucket).toBe('few');
    expect(s.block_density.data).not.toHaveProperty('count');
    expect(s.block_density.data).not.toHaveProperty('verified_users_count');

    // Money Signals — composed from the current SQL snapshot.
    expect(s.bill_benchmark.status).toBe('ready');
    expect(s.bill_benchmark.data.band_low).toBe(165);
    expect(s.bill_benchmark.data.band_high).toBe(210);

    // Not-yet-wired launch sections degrade independently to unavailable:
    // incentives is license-gated (DSIRE), and civic_election is key-gated
    // (GOOGLE_CIVIC_API_KEY is unset in tests).
    expect(s.incentives.status).toBe('unavailable');
    expect(s.civic_election.status).toBe('unavailable');

    // Phase-2/3 sections are wired: whatever the mocked providers yield,
    // each is present with a valid envelope status and can never sink
    // the response (section-level degradation).
    for (const id of ['lead_radon', 'sunrise_sunset', 'drinking_water', 'environmental_hazards', 'civic_districts', 'seismic', 'wildfire']) {
      expect(s[id]).toBeDefined();
      expect(['ready', 'partial', 'stale', 'unavailable', 'error']).toContain(s[id].status);
    }
    // The viewer owns this Home: rent sections are a renter's, not an owner's.
    expect(s.rent_band).toBeUndefined();
    expect(s.real_rent).toBeUndefined();
  });

  test('bill benchmark preserves major-unit amounts across matching months', async () => {
    seedHome();
    seedBenchmarks([
      { geohash: GEOHASH, bill_type: 'electric', avg_amount: 165.0, household_count: 14 },
      { geohash: GEOHASH, bill_type: 'electric', avg_amount: 210.0, household_count: 14 },
    ]);
    // The canonical SQL snapshot returns decimal major units: $142/mo average.
    seedOwnMonths([
      { id: 'b1', home_id: HOME_ID, bill_type: 'electric', amount: 142.0 },
      { id: 'b2', home_id: HOME_ID, bill_type: 'electric', amount: 142.0 },
    ]);

    const res = await request(app).get(`/api/homes/${HOME_ID}/intelligence`).set('x-test-user-id', USER);

    expect(res.status).toBe(200);
    const s = sectionsById(res.body);
    // band 165–210 (mid 187.5); your $142 ⇒ ~24% below, not ~7500% above.
    expect(s.bill_benchmark.data.your_amount).toBe(142);
    expect(s.bill_benchmark.data.comparison).toBe('lower');
    expect(s.bill_benchmark.data.comparison_pct).toBe(-24);
  });

  test("a missing ATTOM key still reads what the Home holds; with nothing held, the household's entries show, labeled (not a 500)", async () => {
    seedHome();
    // ATTOM_API_KEY is deleted in beforeEach.
    propertyIntelligenceService.getProfile.mockResolvedValue({
      profile: propertyIntelligenceService.buildFallbackProfile({ id: HOME_ID, year_built: 1979, sq_ft: 1840, bedrooms: 3, bathrooms: 2, home_type: 'house' }),
      source: 'fallback',
      lookup: null,
    });

    const res = await request(app).get(`/api/homes/${HOME_ID}/intelligence`).set('x-test-user-id', USER);

    expect(res.status).toBe(200);
    const s = sectionsById(res.body);
    expect(s.your_home.band).toBe('B');
    expect(s.your_home.status).toBe('ready');
    expect(s.your_home.source).toBe('Details your household entered');
    expect(s.your_home.data.bedrooms).toBe(3);
    expect(s.your_home.data.estimated_value).toBeNull();
    // Handed the Home row Place already read, so it isn't read again.
    expect(propertyIntelligenceService.getProfile).toHaveBeenCalledWith(HOME_ID, expect.objectContaining({ home: expect.objectContaining({ id: HOME_ID }) }));
  });

  test('with an ATTOM key, Your Home composes exact property facts', async () => {
    process.env.ATTOM_API_KEY = 'test-attom-key';
    seedHome();
    propertyIntelligenceService.getProfile.mockResolvedValue({
      profile: {
        year_built: 1979,
        sqft: 1840,
        bedrooms: 3,
        bathrooms: 2,
        lot_sqft: 5200,
        property_type: 'single_family',
        estimated_value: 612000,
        value_range_low: 590000,
        value_range_high: 640000,
        cached_at: '2026-05-01T00:00:00.000Z',
      },
      source: 'attom',
    });

    const res = await request(app).get(`/api/homes/${HOME_ID}/intelligence`).set('x-test-user-id', USER);

    expect(res.status).toBe(200);
    const s = sectionsById(res.body);
    expect(s.your_home.status).toBe('ready');
    expect(s.your_home.data.estimated_value).toBe(612000);
    expect(s.your_home.data.year_built).toBe(1979);
    // Handed the Home row Place already read, so it isn't read again.
    expect(propertyIntelligenceService.getProfile).toHaveBeenCalledWith(HOME_ID, expect.objectContaining({ home: expect.objectContaining({ id: HOME_ID }) }));
  });

  test('a single failing source degrades only its section (no 500)', async () => {
    seedHome();
    providerOrchestrator.getHubToday.mockRejectedValue(new Error('NOAA down'));

    const res = await request(app).get(`/api/homes/${HOME_ID}/intelligence`).set('x-test-user-id', USER);

    expect(res.status).toBe(200);
    const s = sectionsById(res.body);
    // Today degraded...
    expect(s.weather.status).toBe('unavailable');
    expect(s.air_quality.status).toBe('unavailable');
    // ...but other sources still composed.
    expect(s.flood.status).toBe('ready');
  });

  test('verified occupancy lifts the viewer to T4', async () => {
    seedHome({ owner_id: 'someone-else' });
    seedTable('HomeOccupancy', [{
      id: 'occ-1',
      home_id: HOME_ID,
      user_id: USER,
      is_active: true,
      start_at: null,
      end_at: null,
      verification_status: 'verified',
      role_base: 'member',
    }]);

    const res = await request(app).get(`/api/homes/${HOME_ID}/intelligence`).set('x-test-user-id', USER);

    expect(res.status).toBe(200);
    expect(res.body.tier).toBe('T4');
  });

  test.each([
    ['household', false, 'T3'], ['household', true, 'T3'],
    ['address', false, 'T4'], ['legacy', false, 'T4'], [undefined, false, 'T4'],
  ])('address provenance %s co-owner=%s resolves %s through the existing endpoint', async (verification_source, coOwner, tier) => {
    seedHome({ owner_id: coOwner ? USER : 'someone-else' });
    seedTable('HomeOccupancy', [{ id: 'occ-provenance', home_id: HOME_ID, user_id: USER,
      is_active: true, start_at: null, end_at: null, verification_status: 'verified',
      verification_source, role_base: 'lease_resident' }]);
    const res = await request(app).get(`/api/homes/${HOME_ID}/intelligence?sections=weather,real_rent`).set('x-test-user-id', USER);
    expect(res.status).toBe(200);
    expect(res.body.tier).toBe(tier);
    const sections = sectionsById(res.body);
    expect(sections.weather.status).toBe('ready');
    if (coOwner) {
      // An owner of the Home gets no rent sections.
      expect(sections.real_rent).toBeUndefined();
      return;
    }
    expect(sections.real_rent.access).toBe(tier === 'T4' ? 'available' : 'locked');
    if (tier === 'T3') {
      expect(sections.real_rent.data).toBeNull();
      expect(JSON.stringify(sections.real_rent)).not.toContain('reports');
    }
  });
  test('address provenance cannot lift a denied private-setup general-access object', () => {
    const { resolveTier } = require('../services/placeIntelligenceService');
    expect(resolveTier({ hasAccess: false, occupancy: { verification_status: 'verified', verification_source: 'address' } })).toBe('T1');
    expect(resolveTier({ hasAccess: false, occupancy: { verification_status: 'verified', verification_source: 'household' } })).toBe('T1');
    expect(resolveTier({ hasAccess: true, occupancy: { verification_status: 'pending', verification_source: 'address' } })).toBe('T3');
  });

  test('denies a viewer with no access', async () => {
    seedHome();
    setRpcMock(async name => name === 'home_record_context'
      ? {data:{allowed:true,private:true,user_id:OTHER,permissions:[]},error:null}
      : {data:null,error:{message:'Unconfigured RPC'}});
    const res = await request(app).get(`/api/homes/${HOME_ID}/intelligence`).set('x-test-user-id', OTHER);
    expect(res.status).toBe(403);
    seedHome({owner_id:'someone-else',created_by_user_id:OTHER});
    const own = await request(app).get(`/api/homes/${HOME_ID}/intelligence`).set('x-test-user-id', OTHER);
    expect(own.status).toBe(200);
    expect(own.body.tier).toBe('T1');
    expect(own.headers['cache-control']).toBe('private, no-store');
    for (const section of Object.values(sectionsById(own.body))) {
      if (['B','C','D'].includes(section.band)) {
        expect(section.access).toBe('locked');
        expect(section.data).toBeNull();
      }
    }
    for (const [home_status,security_state] of [['archived','normal'],['merged','normal'],['active','frozen'],['active','frozen_silent'],['active','disputed']]) {
      seedHome({owner_id:'someone-else',created_by_user_id:OTHER,home_status,security_state});
      expect((await request(app).get(`/api/homes/${HOME_ID}/intelligence`).set('x-test-user-id',OTHER)).status).toBe(403);
    }
    seedHome({owner_id:'someone-else',created_by_user_id:OTHER});
    seedTable('HomeOwner', [{id:'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',home_id:HOME_ID,subject_id:OTHER,subject_type:'user',owner_status:'revoked',is_primary_owner:false}]);
    expect((await request(app).get(`/api/homes/${HOME_ID}/intelligence`).set('x-test-user-id',OTHER)).status).toBe(403);
    seedTable('HomeOwner', []);
    setRpcMock(async () => ({data:null,error:{message:'Authority unavailable'}}));
    expect((await request(app).get(`/api/homes/${HOME_ID}/intelligence`).set('x-test-user-id',OTHER)).status).toBe(503);
    let reads=0;
    setRpcMock(async name => name==='home_record_context'
      ? {data:{allowed:++reads===1,private:true,user_id:OTHER,permissions:[]},error:null}
      : {data:null,error:{message:'Unconfigured RPC'}});
    expect((await request(app).get(`/api/homes/${HOME_ID}/intelligence`).set('x-test-user-id',OTHER)).status).toBe(503);
  });

  // real_rent is the FIRST section to use Band D (the proven-resident
  // tier). The band machinery existed but had never carried a section,
  // so these pin that the gate actually bites — a claimed-but-unverified
  // owner must not see what the block pays, and must not be able to
  // infer the block's progress either.
  describe('real_rent — the first Band D section', () => {
    test('a claimed-but-unverified renter gets a locked envelope with no data', async () => {
      seedHome({ owner_id: 'someone-else' });
      seedTable('HomeOccupancy', [{ id: 'occ-household', home_id: HOME_ID, user_id: USER, is_active: true, start_at: null,
        end_at: null, verification_status: 'verified', verification_source: 'household', role_base: 'lease_resident' }]);
      const res = await request(app).get(`/api/homes/${HOME_ID}/intelligence`).set('x-test-user-id', USER);

      expect(res.body.tier).toBe('T3');
      const realRent = sectionsById(res.body).real_rent;
      expect(realRent).toBeDefined();
      expect(realRent.access).toBe('locked');
      expect(realRent.data).toBeNull();
      // Not even the block's progress leaks below the tier.
      expect(JSON.stringify(realRent)).not.toContain('reports');
      expect(realRent.unavailable_reason).toMatch(/verify your address/i);
    });

    test('a verified resident gets the section, in its honest building state', async () => {
      seedHome({ owner_id: 'someone-else' });
      seedTable('HomeOccupancy', [{
        id: 'occ-1',
        home_id: HOME_ID,
        user_id: USER,
        is_active: true,
        start_at: null,
        end_at: null,
        verification_status: 'verified',
        role_base: 'lease_resident',
      }]);

      const res = await request(app).get(`/api/homes/${HOME_ID}/intelligence`).set('x-test-user-id', USER);

      expect(res.body.tier).toBe('T4');
      const realRent = sectionsById(res.body).real_rent;
      expect(realRent.access).toBe('available');
      // An empty block is 'building' with progress — never an error and
      // never an empty state.
      expect(realRent.status).toBe('partial');
      expect(realRent.data.state).toBe('building');
      expect(realRent.data.reports).toBe(0);
      expect(realRent.data.needed).toBe(10);
      expect(realRent.data.summary).toMatch(/first/i);
      // Below the floor NOTHING about money is present.
      expect(realRent.data.rent_median).toBeNull();
      expect(realRent.data.rent_p25).toBeNull();
      expect(realRent.data.sample_size).toBeNull();
    });
  });

  // ── Ballot (docs/ballot-implementation-plan-2026-09-24.md): the payload is
  // for apps that ask for it (`ballot=1`) AND users the flag allows. An older
  // app never asks, so it never sees a Ballot field (an after-election card
  // would read "In 0 days" there). The route decides once, from req.user.
  describe('Ballot opt-in (ballot=1)', () => {
    const OREGON = {
      result: {
        geographies: {
          States: [{ GEOID: '41', NAME: 'Oregon', STATE: '41' }],
          Counties: [{ GEOID: '41051', NAME: 'Multnomah County', STATE: '41', COUNTY: '051' }],
          'Incorporated Places': [{ GEOID: '4159000', NAME: 'Portland city', STATE: '41', PLACE: '59000' }],
        },
      },
    };
    const getSection = async (id, query = '', user = USER) => {
      const res = await request(app)
        .get(`/api/homes/${HOME_ID}/intelligence?sections=${id}${query}`)
        .set('x-test-user-id', user);
      expect(res.status).toBe(200);
      return sectionsById(res.body)[id];
    };
    const flagFor = (betaUserIds, enabledGlobally = false) => seedTable('FeatureFlag', [{
      flag_name: 'ballot_p0', enabled_globally: enabledGlobally, enabled_for_internal_team: false, beta_user_ids: betaUserIds,
    }]);

    beforeEach(() => {
      featureFlagService.invalidateFlagCache();
      seedHome();
      // The card reads the real clock: fix only the date, inside Oregon's season.
      jest.useFakeTimers({
        now: new Date('2026-10-05T19:00:00.000Z'),
        doNotFake: ['nextTick', 'setImmediate', 'setTimeout', 'setInterval', 'clearTimeout', 'clearInterval', 'clearImmediate', 'queueMicrotask', 'performance', 'hrtime'],
      });
      global.fetch = jest.fn((url) => Promise.resolve(String(url).includes('geocoding.geo.census.gov')
        ? { ok: true, status: 200, json: () => Promise.resolve(OREGON) }
        : { ok: false, status: 500, json: () => Promise.resolve(null) }));
    });

    afterEach(() => {
      jest.restoreAllMocks();
      jest.useRealTimers();
      delete global.fetch;
      featureFlagService.invalidateFlagCache();
    });

    test('an app that did not ask for Ballot gets the pre-Ballot section, even with the flag on for everyone', async () => {
      flagFor([], true);
      const env = await getSection('civic_election');
      expect(env.status).toBe('unavailable');
      expect(env.data ?? null).toBeNull();
      expect(global.fetch).not.toHaveBeenCalled();
    });

    test('ballot=1 without the flag for this user is the pre-Ballot section too', async () => {
      flagFor([OTHER]);
      const env = await getSection('civic_election', '&ballot=1');
      expect(env.status).toBe('unavailable');
      expect(global.fetch).not.toHaveBeenCalled();
    });

    test('ballot=1 with the flag gives the Your ballot card, and the governments on the Civic page', async () => {
      flagFor([USER]);
      const card = await getSection('civic_election', '&ballot=1');
      expect(card.status).toBe('ready');
      expect(card.data).toMatchObject({ coverage: 'supported', state: 'OR', election_id: '2026-11-03-general', phase: 'in_season' });
      const civic = await getSection('civic_districts', '&ballot=1');
      expect(civic.data.governments).toMatchObject({ count: 4, count_is_minimum: true });
      // …and only when asked: the same page without ballot=1 carries no governments.
      const plain = await getSection('civic_districts');
      expect(plain.data).not.toHaveProperty('governments');
    });

    test('the flag is evaluated once per request, from the signed-in user, and only for ballot=1', async () => {
      flagFor([USER]);
      const isEnabled = jest.spyOn(featureFlagService, 'isFeatureEnabled');
      await getSection('civic_election');
      expect(isEnabled).not.toHaveBeenCalled();
      await getSection('civic_election', '&ballot=1');
      expect(isEnabled).toHaveBeenCalledTimes(1);
      expect(isEnabled).toHaveBeenCalledWith('ballot_p0', expect.objectContaining({ id: USER }));
    });
  });
});
