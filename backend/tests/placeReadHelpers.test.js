/**
 * Tests for the Place read helpers (W0.4)
 *
 *  - densityReader.bucketForCount / getDensityBucket
 *      k-anon flooring: small N collapses to 'forming'/'none', and the raw
 *      verified-neighbor count is never surfaced.
 *  - billBenchmarkReader.relativeToPeers / getBillBenchmark
 *      peer-relative comparison + the household display floor.
 *
 * Uses the shared in-memory supabaseAdmin mock (wired via jest moduleNameMapper),
 * seeded per-test.
 */

const { resetTables, seedTable, setRpcMock } = require('./__mocks__/supabaseAdmin');

const {
  getDensityBucket,
  bucketForCount,
  DENSITY_BUCKET,
  K_ANON_MIN,
  FEW_MAX,
  bandVerifiedHomes,
  bandCategoryDemand,
  localPotentialForBusiness,
} = require('../services/place/densityReader');

const {
  getBillBenchmark,
  relativeToPeers,
  BENCHMARK_DISPLAY_MIN,
} = require('../services/place/billBenchmarkReader');

function seedPeerMonths(rows) {
  setRpcMock(async name => name === 'read_bill_peer_months'
    ? { data: rows, error: null } : { data: null, error: { message: 'Unconfigured RPC' } });
}

const VALID_BUCKETS = ['none', 'forming', 'few', 'growing'];

beforeEach(() => resetTables());

// ─────────────────────────────────────────────────────────────────────────
// bucketForCount — the k-anon flooring (the core VERIFY requirement)
// ─────────────────────────────────────────────────────────────────────────
describe('densityReader.bucketForCount — k-anon flooring', () => {
  it('maps 0 (and empty cells) to "none"', () => {
    expect(bucketForCount(0)).toBe('none');
  });

  it('floors small N (1..K_ANON_MIN-1) to "forming" — never the raw count', () => {
    for (let n = 1; n < K_ANON_MIN; n += 1) {
      const bucket = bucketForCount(n);
      expect(bucket).toBe('forming');
      // Must be the enum string, never the underlying number.
      expect(typeof bucket).toBe('string');
      expect(bucket).not.toBe(n);
    }
  });

  it('maps the "few" band [K_ANON_MIN .. FEW_MAX] to "few"', () => {
    expect(bucketForCount(K_ANON_MIN)).toBe('few'); // lower edge
    expect(bucketForCount(12)).toBe('few');
    expect(bucketForCount(FEW_MAX)).toBe('few'); // upper edge
  });

  it('maps counts above FEW_MAX to "growing"', () => {
    expect(bucketForCount(FEW_MAX + 1)).toBe('growing');
    expect(bucketForCount(50)).toBe('growing');
    expect(bucketForCount(500)).toBe('growing');
  });

  it('never returns a raw number — only the bucket enum, for any input', () => {
    const inputs = [-5, -1, 0, 1, 3, 4, 5, 9, 20, 21, 100, 9999];
    for (const n of inputs) {
      const bucket = bucketForCount(n);
      expect(typeof bucket).toBe('string');
      expect(VALID_BUCKETS).toContain(bucket);
      expect(bucket).not.toBe(String(n));
    }
  });

  it('treats negative / non-finite / garbage input as "none" (fail closed)', () => {
    expect(bucketForCount(-1)).toBe('none');
    expect(bucketForCount(-100)).toBe('none');
    expect(bucketForCount(NaN)).toBe('none');
    expect(bucketForCount(Infinity)).toBe('none');
    expect(bucketForCount(null)).toBe('none');
    expect(bucketForCount(undefined)).toBe('none');
    expect(bucketForCount('not-a-number')).toBe('none');
  });

  it('pins the k-anon policy values themselves', () => {
    // The boundary assertions below are parameterised on these constants,
    // which makes them tautological on their own — dropping K_ANON_MIN to 3
    // would leave the whole block green. Pin the policy here so a change to
    // the floor is a deliberate edit to this line, not a silent loosening.
    expect(K_ANON_MIN).toBe(10);
    expect(FEW_MAX).toBe(24);
  });

  it('floors fractional counts before bucketing', () => {
    // Parameterised on the constants: the k-anon floor moved once already
    // (5 → 10, reconciling a second inline copy that served the dashboard),
    // and a hardcoded expectation hides the next move instead of catching it.
    expect(bucketForCount(K_ANON_MIN - 0.1)).toBe('forming'); // floors below the floor
    expect(bucketForCount(K_ANON_MIN + 0.9)).toBe('few');     // floors onto the band
    expect(bucketForCount(String(K_ANON_MIN))).toBe('few');   // numeric string
  });

  it('exposes a frozen, ordered bucket enum', () => {
    expect(DENSITY_BUCKET).toEqual({
      NONE: 'none', FORMING: 'forming', FEW: 'few', GROWING: 'growing',
    });
    expect(Object.isFrozen(DENSITY_BUCKET)).toBe(true);
  });
});

// ─────────────────────────────────────────────────────────────────────────
// getDensityBucket — reads NeighborhoodPreview, returns the bucket ONLY
// ─────────────────────────────────────────────────────────────────────────
describe('densityReader.getDensityBucket', () => {
  it('floors a small seeded count to "forming" and never leaks the raw count', async () => {
    seedTable('NeighborhoodPreview', [
      { geohash: 'c20fbf', verified_users_count: 2, last_milestone_notified: 0 },
    ]);

    const result = await getDensityBucket('c20fbf');

    expect(result).toEqual({ geohash: 'c20fbf', bucket: 'forming' });
    // No raw-count fields surface through the helper.
    expect(result).not.toHaveProperty('verified_users_count');
    expect(result).not.toHaveProperty('count');
    expect(Object.values(result)).not.toContain(2);
  });

  it('returns "none" for an empty (0-count) cell', async () => {
    seedTable('NeighborhoodPreview', [
      { geohash: 'c20fbf', verified_users_count: 0, last_milestone_notified: 0 },
    ]);
    const result = await getDensityBucket('c20fbf');
    expect(result.bucket).toBe('none');
  });

  it('returns "few" / "growing" for larger cells', async () => {
    seedTable('NeighborhoodPreview', [
      { geohash: 'few000', verified_users_count: 12 },
      { geohash: 'grw000', verified_users_count: 60 },
    ]);
    expect((await getDensityBucket('few000')).bucket).toBe('few');
    expect((await getDensityBucket('grw000')).bucket).toBe('growing');
  });

  it('fails closed to "none" for an unknown geohash', async () => {
    seedTable('NeighborhoodPreview', []);
    const result = await getDensityBucket('nowhere');
    expect(result).toEqual({ geohash: 'nowhere', bucket: 'none' });
  });

  it('fails closed to "none" for missing/invalid geohash input', async () => {
    expect((await getDensityBucket('')).bucket).toBe('none');
    expect((await getDensityBucket(null)).bucket).toBe('none');
    expect((await getDensityBucket(undefined)).bucket).toBe('none');
  });
});

// ─────────────────────────────────────────────────────────────────────────
// Local verified-home potential (Wave F, F-INV-3): k-anon bands, never a raw
// count, home-based coarsening
// ─────────────────────────────────────────────────────────────────────────
describe('densityReader.bandVerifiedHomes — step-floored k-anon bands', () => {
  it('shows nothing countable below K_ANON_MIN (6 homes → "Growing nearby", never "6")', () => {
    for (let n = 0; n < K_ANON_MIN; n += 1) {
      expect(bandVerifiedHomes(n)).toEqual({ tier: 'forming', count_floor: null, display: 'Growing nearby' });
    }
    expect(JSON.stringify(bandVerifiedHomes(6))).not.toMatch(/6/);
  });

  it('floors to 10s below 100, 25s below 500 and 50s from 500 (47 → "40+", never "47")', () => {
    expect(bandVerifiedHomes(47)).toEqual({ tier: 'ready', count_floor: 40, display: '40+ verified homes' });
    expect(JSON.stringify(bandVerifiedHomes(47))).not.toMatch(/47/);
    expect(bandVerifiedHomes(10).count_floor).toBe(10);
    expect(bandVerifiedHomes(99).count_floor).toBe(90);
    expect(bandVerifiedHomes(100).count_floor).toBe(100);
    expect(bandVerifiedHomes(438)).toEqual({ tier: 'ready', count_floor: 425, display: '425+ verified homes' });
    expect(bandVerifiedHomes(499).count_floor).toBe(475);
    expect(bandVerifiedHomes(500).count_floor).toBe(500);
    expect(bandVerifiedHomes(1284)).toEqual({ tier: 'ready', count_floor: 1250, display: '1,250+ verified homes' });
  });

  it('never exceeds the real count, moves by whole steps, and hides single-home changes inside a step', () => {
    let last = 0;
    for (let n = K_ANON_MIN; n <= 3000; n += 1) {
      const { count_floor: floor } = bandVerifiedHomes(n);
      const step = n < 100 ? 10 : n < 500 ? 25 : 50;
      expect(floor).toBeLessThanOrEqual(n);
      expect(n - floor).toBeLessThan(step);
      expect(floor % step).toBe(0);
      expect(floor).toBeGreaterThanOrEqual(last);
      last = floor;
    }
    // One more verified home inside a step reads the same.
    expect(bandVerifiedHomes(41)).toEqual(bandVerifiedHomes(42));
  });

  it('fails closed on junk input', () => {
    for (const junk of [null, undefined, NaN, -5, 'lots', Infinity]) {
      expect(bandVerifiedHomes(junk).count_floor).toBeNull();
    }
  });
});

describe('densityReader.bandCategoryDemand', () => {
  it('shows no count below 5 local requests', () => {
    expect(bandCategoryDemand(0)).toEqual({ tier: 'none', count: 0, display: 'No local requests yet' });
    for (let n = 1; n < 5; n += 1) {
      expect(bandCategoryDemand(n)).toEqual({ tier: 'few', count: null, display: 'A few local requests' });
    }
    expect(bandCategoryDemand(14)).toEqual({ tier: 'active', count: 14, display: '14 local requests in 30 days' });
  });
});

describe('densityReader.localPotentialForBusiness', () => {
  const PDX = { latitude: 45.5231, longitude: -122.6765 };
  const answer = (cellCount, demand = 0, calls = []) => setRpcMock(async (name, args) => {
    calls.push({ name, args });
    if (name === 'neighborhood_preview_cell_counts') {
      // Every count sits in the business's own geohash-6 cell.
      const own = require('../utils/geohash').encodeGeohash(PDX.latitude, PDX.longitude, 6);
      return { data: args.p_cells.includes(own) ? [{ geohash: own, verified_users_count: cellCount }] : [], error: null };
    }
    if (name === 'local_ask_demand_count') return { data: demand, error: null };
    return { data: null, error: { message: 'Unconfigured RPC' } };
  });

  it('6 verified homes read "forming" on every radius, with no number', async () => {
    answer(6);
    const out = await localPotentialForBusiness({ ...PDX });
    expect(out.radii.map((r) => r.radius_miles)).toEqual([1, 3, 5]);
    for (const r of out.radii) expect(r).toMatchObject({ tier: 'forming', count_floor: null, display: 'Growing nearby' });
    expect(JSON.stringify(out)).not.toMatch(/"6"|\b6\+|: 6\b/);
  });

  it('47 verified homes read "40+ verified homes", never 47', async () => {
    answer(47);
    const out = await localPotentialForBusiness({ ...PDX });
    expect(out.default_radius_miles).toBe(3);
    expect(out.radii.find((r) => r.radius_miles === 3)).toEqual({ radius_miles: 3, tier: 'ready', count_floor: 40, display: '40+ verified homes' });
    expect(JSON.stringify(out)).not.toMatch(/47/);
  });

  it('reads every radius in one query of the largest radius\'s cells', async () => {
    const calls = [];
    answer(120, 0, calls);
    await localPotentialForBusiness({ ...PDX });
    expect(calls.filter((c) => c.name === 'neighborhood_preview_cell_counts')).toHaveLength(1);
    const { p_cells: cells } = calls[0].args;
    expect(cells.length).toBeGreaterThan(100);
    expect(cells.every((c) => /^[0-9b-hjkmnp-z]{6}$/.test(c))).toBe(true);
  });

  it('a home-based business drops the 1-mile radius and is measured from its geohash-5 cell, not its address', async () => {
    const callsA = [];
    answer(47, 0, callsA);
    const a = await localPotentialForBusiness({ ...PDX, isHomeBased: true });
    expect(a.is_home_based).toBe(true);
    expect(a.radii.map((r) => r.radius_miles)).toEqual([3, 5]);
    // Another address in the same geohash-5 cell reads exactly the same cells: the private address never centers it.
    const callsB = [];
    answer(47, 0, callsB);
    await localPotentialForBusiness({ latitude: PDX.latitude + 0.004, longitude: PDX.longitude - 0.006, isHomeBased: true });
    const prefix5 = require('../utils/geohash').encodeGeohash(PDX.latitude, PDX.longitude, 5);
    expect(require('../utils/geohash').encodeGeohash(PDX.latitude + 0.004, PDX.longitude - 0.006, 5)).toBe(prefix5);
    expect([...callsB[0].args.p_cells].sort()).toEqual([...callsA[0].args.p_cells].sort());
  });

  it('bands local category demand from the same center', async () => {
    const calls = [];
    answer(0, 3, calls);
    const few = await localPotentialForBusiness({ ...PDX, categories: ['plumbing'], serviceRadiusMiles: 2 });
    expect(few.category_demand_30d).toEqual({ tier: 'few', count: null, display: 'A few local requests' });
    const demandCall = calls.find((c) => c.name === 'local_ask_demand_count');
    // At least 5 miles, whatever the service radius.
    expect(demandCall.args.p_radius_m).toBeCloseTo(5 * 1609.344, 3);
    answer(0, 14);
    expect((await localPotentialForBusiness({ ...PDX, categories: ['plumbing'] })).category_demand_30d.display)
      .toBe('14 local requests in 30 days');
  });

  it('fails closed: a read error answers null, not a guess', async () => {
    setRpcMock(async () => ({ data: null, error: { message: 'boom' } }));
    expect(await localPotentialForBusiness({ ...PDX })).toBeNull();
    expect(await localPotentialForBusiness({ latitude: 'x', longitude: 1 })).toBeNull();
  });
});

// ─────────────────────────────────────────────────────────────────────────
// relativeToPeers — peer-relative comparison (pure)
// ─────────────────────────────────────────────────────────────────────────
describe('billBenchmarkReader.relativeToPeers', () => {
  it('reports "above" with a signed percent when the resident pays more', () => {
    expect(relativeToPeers(14200, 12500)).toEqual({ delta_pct: 14, relation: 'above' });
  });

  it('reports "below" when the resident pays less', () => {
    expect(relativeToPeers(10000, 12500)).toEqual({ delta_pct: -20, relation: 'below' });
  });

  it('reports "typical" inside the ±5% dead-band', () => {
    expect(relativeToPeers(12500, 12500)).toEqual({ delta_pct: 0, relation: 'typical' });
    expect(relativeToPeers(12800, 12500).relation).toBe('typical'); // +2%
  });

  it('returns null for missing / non-positive inputs', () => {
    expect(relativeToPeers(null, 12500)).toBeNull();
    expect(relativeToPeers(12500, 0)).toBeNull();
    expect(relativeToPeers(0, 12500)).toBeNull();
    expect(relativeToPeers(NaN, 12500)).toBeNull();
  });
});

// ─────────────────────────────────────────────────────────────────────────
// getBillBenchmark — reads current SQL peer months, gated by the household display floor
// ─────────────────────────────────────────────────────────────────────────
describe('billBenchmarkReader.getBillBenchmark', () => {
  it('returns the most recent displayable month with a peer comparison', async () => {
    seedPeerMonths([
      { bill_type: 'electric', currency: 'USD', month: '2026-03', avg_amount: 125.0, median_amount: 120.0, household_count: 18 },
      { bill_type: 'electric', currency: 'USD', month: '2026-01', avg_amount: 130.0, median_amount: 128.0, household_count: 22 },
    ]);

    const result = await getBillBenchmark('c20fbf', 'electric', { userAmountCents: 14200 });

    expect(result.status).toBe('ok');
    expect(result.period).toEqual({ month: 3, year: 2026 }); // most recent
    expect(result.avg_amount_cents).toBe(12500);
    expect(result.median_amount_cents).toBe(12000);
    expect(result.household_count).toBe(18);
    expect(result.comparison).toEqual({ delta_pct: 14, relation: 'above' });
  });

  it('omits the comparison when no resident amount is provided', async () => {
    seedPeerMonths([
      { bill_type: 'electric', currency: 'USD', month: '2026-03', avg_amount: 125.0, median_amount: 120.0, household_count: 18 },
    ]);
    const result = await getBillBenchmark('c20fbf', 'electric');
    expect(result.status).toBe('ok');
    expect(result.comparison).toBeNull();
  });

  it('returns insufficient_data (no amounts) below the display floor', async () => {
    seedPeerMonths([
      { bill_type: 'electric', currency: 'USD', month: '2026-03', avg_amount: null, median_amount: null, household_count: 6 },
    ]);

    const result = await getBillBenchmark('c20fbf', 'electric', { userAmountCents: 14200 });

    expect(result.status).toBe('insufficient_data');
    expect(result.needed).toBe(BENCHMARK_DISPLAY_MIN - 6); // 4 more households
    expect(result).not.toHaveProperty('avg_amount_cents');
    expect(result).not.toHaveProperty('comparison');
  });

  it('returns unavailable when there is no row for the geohash+type', async () => {
    seedPeerMonths([]);
    const result = await getBillBenchmark('c20fbf', 'electric');
    expect(result.status).toBe('unavailable');
  });

  it('returns unavailable for missing geohash or bill type', async () => {
    expect((await getBillBenchmark('', 'electric')).status).toBe('unavailable');
    expect((await getBillBenchmark('c20fbf', '')).status).toBe('unavailable');
  });
});
