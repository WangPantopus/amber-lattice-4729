const supabaseAdmin = require('../config/supabaseAdmin');
const logger = require('../utils/logger');
const {
  ensureRegionCoverage,
  provisionInstantRegion,
  hasUsableCoordinates,
} = require('../services/seederProvisioningService');

jest.mock('../config/supabaseAdmin', () => ({
  from: jest.fn(),
}));

jest.mock('../utils/logger', () => ({
  info: jest.fn(),
  warn: jest.fn(),
  error: jest.fn(),
}));

// A query builder that records its filters and answers from `answer(table, query)`.
function fakeFrom(answer, calls) {
  return (table) => {
    const query = { table, op: 'select', filters: [], payload: null };
    const chain = {};
    for (const method of ['select', 'eq', 'neq', 'is', 'in', 'like', 'order', 'limit', 'range']) {
      chain[method] = jest.fn((...args) => {
        if (method !== 'select' || query.op === 'select') query.filters.push([method, ...args]);
        return chain;
      });
    }
    for (const op of ['insert', 'update']) {
      chain[op] = jest.fn((payload) => {
        Object.assign(query, { op, payload });
        calls.push({ table, op, payload });
        return chain;
      });
    }
    chain.upsert = jest.fn(async (payload) => {
      calls.push({ table, op: 'upsert', payload });
      return { error: null };
    });
    chain.maybeSingle = jest.fn(async () => answer(table, query));
    chain.single = jest.fn(async () => answer(table, query));
    chain.then = (resolve, reject) => Promise.resolve(answer(table, query)).then(resolve, reject);
    return chain;
  };
}

describe('seederProvisioningService', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  test('hasUsableCoordinates rejects null island', () => {
    expect(hasUsableCoordinates(45.5, -122.6)).toBe(true);
    expect(hasUsableCoordinates(0, 0)).toBe(false);
    expect(hasUsableCoordinates(null, -122.6)).toBe(false);
  });

  test('ensureRegionCoverage ignores null-island coordinates', async () => {
    await ensureRegionCoverage({
      latitude: 0,
      longitude: 0,
      city: 'Camas',
      state: 'WA',
      userId: 'user-1',
    });

    expect(supabaseAdmin.from).not.toHaveBeenCalled();
  });

  test('provisionInstantRegion ignores null-island coordinates', async () => {
    await provisionInstantRegion({
      latitude: 0,
      longitude: 0,
      city: 'Camas',
      state: 'WA',
    });

    expect(supabaseAdmin.from).not.toHaveBeenCalled();
    expect(logger.warn).toHaveBeenCalled();
  });

  test('provisionInstantRegion makes the county region for valid coordinates, keyed by the county', async () => {
    const calls = [];
    const keyOf = (query) => query.filters.find(([method, column]) => method === 'eq' && column === 'geo_key')?.[2];
    supabaseAdmin.from.mockImplementation(fakeFrom((table, query) => {
      if (table === 'User') return { data: { id: 'curator-1' }, error: null };
      if (table === 'seeder_config' && query.op === 'insert') {
        return { data: { ...query.payload }, error: null };
      }
      if (table === 'seeder_config') {
        // The metro's and the state's regions already exist; the county has none, and no region predates the tiers.
        const key = keyOf(query);
        if (key === 'metro:38900' || key === 'state:WA') return { data: { region: key, geo_key: key }, error: null };
        if (query.filters.some(([method, column]) => method === 'is' && column === 'geo_key')) return { data: [], error: null };
        return { data: null, error: null };
      }
      return { data: null, error: null };
    }, calls));

    const row = await provisionInstantRegion({
      latitude: 45.59,
      longitude: -122.4,
      city: 'Camas',
      state: 'WA',
    });

    const inserted = calls.find((call) => call.table === 'seeder_config' && call.op === 'insert');
    expect(inserted.payload).toMatchObject({
      region: 'clark_county_wa',
      geo_tier: 'county',
      geo_key: 'county:53011',
      metro_code: '38900',
      county_fips: '53011',
      state: 'WA',
      provisioned_by: 'instant',
    });
    // The region sits on the county's own point, never the person's.
    expect(inserted.payload.lat).not.toBe(45.59);
    expect(row.geo_key).toBe('county:53011');
    const sources = calls.filter((call) => call.table === 'seeder_sources' && call.op === 'upsert');
    expect(sources.map((call) => call.payload.source_id)).toEqual(expect.arrayContaining([
      'nws_alerts:clark_county_wa', 'usgs_earthquakes:clark_county_wa', 'seasonal:clark_county_wa',
    ]));
    // No point and no person in any log line.
    const logged = JSON.stringify([...logger.info.mock.calls, ...logger.warn.mock.calls, ...logger.error.mock.calls]);
    expect(logged).not.toMatch(/45\.59|-122\.4\b/);
  });
});
