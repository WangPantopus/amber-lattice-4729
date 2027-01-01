/**
 * Tests for the Place read helpers (W0.4)
 *
 *  - densityReader.bucketForCount / getDensityBucket
 *      k-anon flooring: small N collapses to 'forming'/'none', and the raw
 *      verified-neighbor count is never surfaced.
 *
 * Uses the shared in-memory supabaseAdmin mock (wired via jest moduleNameMapper),
 * seeded per-test.
 */

const { resetTables, seedTable } = require('./__mocks__/supabaseAdmin');

const {
  getDensityBucket,
  bucketForCount,
  DENSITY_BUCKET,
  K_ANON_MIN,
  FEW_MAX,
} = require('../services/place/densityReader');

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
