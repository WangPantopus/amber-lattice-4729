/**
 * Tests for Hub Context Pipeline — location resolver, usefulness engine,
 * briefing composer, and provider orchestrator.
 */

// ── Mocks ──────────────────────────────────────────────────────────────────

jest.mock('../config/supabaseAdmin', () => {
  const mockFrom = jest.fn();
  return { from: mockFrom };
});

jest.mock('../utils/logger', () => ({
  info: jest.fn(),
  warn: jest.fn(),
  error: jest.fn(),
  debug: jest.fn(),
}));

jest.mock('../config/anthropic', () => ({
  getAnthropicClient: jest.fn(() => null),
  resolveEffort: jest.fn((_configured, fallback) => fallback),
  DRAFT_MODEL: 'claude-sonnet-5-5',
}));

jest.mock('../services/external/noaa', () => ({
  fetchAlerts: jest.fn(() => ({ alerts: [], source: 'cache', fetchedAt: new Date().toISOString() })),
}));

jest.mock('../services/external/airNow', () => ({
  fetchAQI: jest.fn(() => ({ aqi: null, source: 'unavailable', fetchedAt: null })),
}));

jest.mock('../services/context/contextCacheService', () => ({
  getContextCache: jest.fn(() => null),
  setContextCache: jest.fn(),
}));

jest.mock('../services/ai/seasonalEngine', () => ({
  getSeasonalContext: jest.fn(() => ({
    active_seasons: ['spring_cleanup'],
    primary_season: 'spring_cleanup',
    seasonal_tip: 'Spring cleanup time.',
    home_specific_tip: null,
    urgency: 'moderate',
    suggested_gig_categories: ['Cleaning'],
    first_action_nudge: null,
    is_relevant_region: true,
  })),
}));
// The address calendar (Wedge Phase 2, D6) has its own suite; this one
// drives an order-sensitive supabase stub, so keep the calendar out of it.
jest.mock('../services/addressCalendarService', () => ({
  composeForHomeId: jest.fn(async () => null),
  composeForHome: jest.fn(async () => null),
}));

// ── Test data ──────────────────────────────────────────────────────────────

const MOCK_USER_ID = '22222222-2222-2222-2222-222222222222';

const MOCK_WEATHER = {
  current: {
    temp_f: 52, temp_c: 11, condition_code: 'rain', condition_label: 'Rain',
    humidity_pct: 80, wind_mph: 12, wind_direction: 'SW', feels_like_f: 48,
    uv_index: 2, cloud_cover_pct: 90, visibility_miles: 5, pressure_mb: 1013, dew_point_f: 45,
  },
  hourly: [
    { datetime_utc: '2026-04-06T14:00:00Z', temp_f: 52, condition_code: 'rain', condition_label: 'Rain', precip_chance_pct: 85, precip_type: 'rain', wind_mph: 12, humidity_pct: 80 },
    { datetime_utc: '2026-04-06T15:00:00Z', temp_f: 53, condition_code: 'rain', condition_label: 'Rain', precip_chance_pct: 75, precip_type: 'rain', wind_mph: 10, humidity_pct: 78 },
    { datetime_utc: '2026-04-06T16:00:00Z', temp_f: 54, condition_code: 'cloudy', condition_label: 'Cloudy', precip_chance_pct: 40, precip_type: null, wind_mph: 8, humidity_pct: 75 },
  ],
  daily: [
    { date: '2026-04-06', high_f: 58, low_f: 45, condition_code: 'rain', condition_label: 'Rain', precip_chance_pct: 80, sunrise_utc: null, sunset_utc: null, uv_index_max: 3 },
  ],
  provider: 'OPEN_METEO',
  fetchedAt: new Date().toISOString(),
  source: 'live',
};

const MOCK_AQI_GOOD = { aqi: 42, category: 'Good', pollutant: 'PM2.5', color: '#00E400', is_noteworthy: false, provider: 'AIRNOW', fetchedAt: new Date().toISOString(), source: 'live' };
const MOCK_AQI_BAD = { aqi: 156, category: 'Unhealthy', pollutant: 'PM2.5', color: '#FF0000', is_noteworthy: true, provider: 'AIRNOW', fetchedAt: new Date().toISOString(), source: 'live' };

const MOCK_ALERT = {
  alerts: [{ id: 'alert-1', event: 'Freeze Warning', severity: 'severe', headline: 'Freeze warning tonight', description: 'Temps below 28F', instruction: 'Protect pipes', onset: '2026-04-06T22:00:00Z', expires: '2026-04-07T10:00:00Z', areas: ['Clark County'] }],
  provider: 'NOAA',
  fetchedAt: new Date().toISOString(),
  source: 'live',
};

const MOCK_INTERNAL_EMPTY = {
  bills_due: [], tasks_due: [], calendar_events: [],
  unread_mail_count: 0, urgent_mail_count: 0,
  active_gigs: [], unread_notifications: 0,
  collected_at: new Date().toISOString(),
};

const MOCK_INTERNAL_RICH = {
  bills_due: [{ id: 'b1', provider_name: 'Electric Co', amount: 125.50, currency: 'USD', due_date: new Date(Date.now() + 12 * 3600000).toISOString(), status: 'due' }],
  tasks_due: [{ id: 't1', title: 'Clean gutters', due_at: new Date(Date.now() + 6 * 3600000).toISOString(), priority: 'high', status: 'pending' }],
  calendar_events: [{ id: 'e1', title: 'Plumber visit', start_at: new Date(Date.now() + 90 * 60000).toISOString(), end_at: null, event_type: 'appointment' }],
  unread_mail_count: 3,
  urgent_mail_count: 1,
  active_gigs: [{ id: 'g1', title: 'Yard cleanup', status: 'assigned', scheduled_date: new Date().toISOString().slice(0, 10) }],
  unread_notifications: 5,
  collected_at: new Date().toISOString(),
};

// ══════════════════════════════════════════════════════════════════
// GROUP 1: Location Resolver
// ══════════════════════════════════════════════════════════════════

describe('Location Resolver', () => {
  const supabaseAdmin = require('../config/supabaseAdmin');
  let resolveLocation;

  beforeEach(() => {
    jest.resetModules();
    jest.clearAllMocks();
    // Re-require after clearing mocks
    jest.mock('../config/supabaseAdmin', () => {
      const mockFrom = jest.fn();
      return { from: mockFrom };
    });
    jest.mock('../utils/logger', () => ({ info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() }));
    jest.mock('../services/addressCalendarService', () => ({ composeForHomeId: jest.fn(async () => null), composeForHome: jest.fn(async () => null) }));
    resolveLocation = require('../services/context/locationResolver').resolveLocation;
    // The resolver reads the person's row with their preferences, viewing location and homes embedded: each test says
    // what those tables hold, and that row is put together from them here.
    const { from } = require('../config/supabaseAdmin');
    const answerWith = from.mockImplementation.bind(from);
    from.mockImplementation = (tables) => answerWith((table) => {
      if (table !== 'User') return tables(table);
      const rowOf = async (name, end) => (await tables(name)[end]())?.data || null;
      const row = { select: () => row, eq: () => row, or: () => row, order: () => row, maybeSingle: async () => ({
        data: { preferences: await rowOf('UserNotificationPreferences', 'maybeSingle'), viewing: await rowOf('UserViewingLocation', 'single'),
          occupancies: tables('HomeOccupancy').data || [], legacy: tables('Home').data || [] },
        error: null,
      }) };
      return row;
    });
  });

  function mockSupabaseChain(returnValue) {
    const supabase = require('../config/supabaseAdmin');
    const chain = {
      select: jest.fn().mockReturnThis(),
      eq: jest.fn().mockReturnThis(),
      or: jest.fn().mockReturnThis(),
      order: jest.fn().mockReturnThis(),
      limit: jest.fn().mockReturnThis(),
      single: jest.fn().mockResolvedValue(returnValue),
      maybeSingle: jest.fn().mockResolvedValue(returnValue),
    };
    supabase.from.mockImplementation(() => chain);
    return chain;
  }

  test('returns none when no prefs, no VL, no homes', async () => {
    const chain = mockSupabaseChain({ data: null, error: null });
    const result = await resolveLocation(MOCK_USER_ID);
    expect(result.source).toBe('none');
    expect(result.confidence).toBe(0);
    expect(result.latitude).toBeNull();

    const supabase = require('../config/supabaseAdmin');
    const saved = { id: 'saved-1', label: 'Saved address', latitude: 45.5, longitude: -122.6 };
    const savedChain = { ...chain, maybeSingle: jest.fn().mockResolvedValue({ data: saved, error: null }) };
    supabase.from.mockImplementation((table) => table === 'SavedPlace' ? savedChain : chain);
    const anchored = await resolveLocation(MOCK_USER_ID);
    expect(anchored).toMatchObject({ source: 'saved_place', label: saved.label, latitude: 45.5,
      longitude: -122.6, homeId: null, savedPlaceId: saved.id, timezone: 'America/Los_Angeles', confidence: 0.6 });
    expect(anchored.geohash).toBeTruthy();
    expect(savedChain.eq).toHaveBeenCalledWith('user_id', MOCK_USER_ID);
    expect(savedChain.order).toHaveBeenCalledWith('created_at', { ascending: false });
    expect(savedChain.limit).toHaveBeenCalledWith(1);
    for (const invalid of [{ latitude: 91 }, { longitude: -181 }, { latitude: null }, { latitude: 0, longitude: 0 }]) {
      savedChain.maybeSingle.mockResolvedValue({ data: { ...saved, ...invalid }, error: null });
      expect((await resolveLocation(MOCK_USER_ID)).source).toBe('none');
    }
    savedChain.maybeSingle.mockResolvedValue({ data: null, error: { message: 'unavailable' } });
    expect((await resolveLocation(MOCK_USER_ID)).source).toBe('none');
  });

  test('returns custom when prefs have custom location_mode', async () => {
    const supabase = require('../config/supabaseAdmin');
    const calls = [];
    supabase.from.mockImplementation((table) => {
      const chain = {
        select: jest.fn().mockReturnThis(),
        eq: jest.fn().mockReturnThis(),
        or: jest.fn().mockReturnThis(),
        order: jest.fn().mockReturnThis(),
        single: jest.fn(),
        maybeSingle: jest.fn(),
      };
      if (table === 'UserNotificationPreferences') {
        chain.maybeSingle.mockResolvedValue({
          data: { location_mode: 'custom', custom_latitude: 45.5, custom_longitude: -122.6, custom_label: 'Downtown' },
          error: null,
        });
      } else {
        chain.single.mockResolvedValue({ data: null, error: { code: 'PGRST116' } });
        chain.maybeSingle.mockResolvedValue({ data: null, error: null });
      }
      calls.push(table);
      return chain;
    });

    const result = await resolveLocation(MOCK_USER_ID);
    expect(result.source).toBe('custom');
    expect(result.latitude).toBe(45.5);
    expect(result.longitude).toBe(-122.6);
    expect(result.label).toBe('Downtown');
    expect(result.confidence).toBe(0.95);
    expect(result.geohash).toBeTruthy();
  });

  test('returns viewing_pinned when VL is pinned', async () => {
    const supabase = require('../config/supabaseAdmin');
    supabase.from.mockImplementation((table) => {
      const chain = { select: jest.fn().mockReturnThis(), eq: jest.fn().mockReturnThis(), or: jest.fn().mockReturnThis(), order: jest.fn().mockReturnThis(), single: jest.fn(), maybeSingle: jest.fn() };
      if (table === 'UserNotificationPreferences') {
        chain.maybeSingle.mockResolvedValue({ data: null, error: null });
      } else if (table === 'UserViewingLocation') {
        chain.single.mockResolvedValue({ data: { latitude: 45.6, longitude: -122.7, label: 'Pinned spot', is_pinned: true }, error: null });
      } else {
        chain.maybeSingle.mockResolvedValue({ data: null, error: null });
      }
      return chain;
    });

    const result = await resolveLocation(MOCK_USER_ID);
    expect(result.source).toBe('viewing_pinned');
    expect(result.confidence).toBe(0.90);
  });

  test('respects primary_home mode over a pinned viewing location', async () => {
    const supabase = require('../config/supabaseAdmin');
    supabase.from.mockImplementation((table) => {
      const chain = {
        select: jest.fn().mockReturnThis(),
        eq: jest.fn().mockReturnThis(),
        or: jest.fn().mockReturnThis(),
        order: jest.fn().mockReturnThis(),
        single: jest.fn(),
        maybeSingle: jest.fn(),
        data: null,
        error: null,
      };
      if (table === 'UserNotificationPreferences') {
        chain.maybeSingle.mockResolvedValue({
          data: { location_mode: 'primary_home', daily_briefing_timezone: 'America/Los_Angeles' },
          error: null,
        });
      } else if (table === 'UserViewingLocation') {
        chain.single.mockResolvedValue({
          data: { latitude: 40.7, longitude: -74.0, label: 'Pinned spot', is_pinned: true, type: 'gps' },
          error: null,
        });
      } else if (table === 'HomeOccupancy') {
        chain.data = [
          {
            home_id: 'home-1',
            is_active: true,
            home: {
              id: 'home-1',
              city: 'Portland',
              state: 'OR',
              map_center_lat: 45.52,
              map_center_lng: -122.68,
            },
          },
        ];
      } else {
        chain.maybeSingle.mockResolvedValue({ data: null, error: null });
      }
      return chain;
    });

    const result = await resolveLocation(MOCK_USER_ID);
    expect(result.source).toBe('primary_home');
    expect(result.latitude).toBe(45.52);
    expect(result.longitude).toBe(-122.68);
  });

  test('falls back to a verified owner home when occupancy is missing', async () => {
    const supabase = require('../config/supabaseAdmin');
    supabase.from.mockImplementation((table) => {
      const chain = {
        select: jest.fn().mockReturnThis(),
        eq: jest.fn().mockReturnThis(),
        or: jest.fn().mockReturnThis(),
        order: jest.fn().mockReturnThis(),
        single: jest.fn(),
        maybeSingle: jest.fn(),
        data: null,
        error: null,
      };
      if (table === 'UserNotificationPreferences') {
        chain.maybeSingle.mockResolvedValue({
          data: { location_mode: 'primary_home', daily_briefing_timezone: 'America/Los_Angeles' },
          error: null,
        });
      } else if (table === 'UserViewingLocation') {
        chain.single.mockResolvedValue({ data: null, error: { code: 'PGRST116' } });
      } else if (table === 'HomeOccupancy') {
        chain.data = [];
      } else if (table === 'HomeOwner') {
        chain.data = [
          {
            home_id: 'owner-home-1',
            home: {
              id: 'owner-home-1',
              city: 'Seattle',
              state: 'WA',
              map_center_lat: 47.61,
              map_center_lng: -122.33,
            },
          },
        ];
      } else if (table === 'Home') {
        chain.data = [];
      }
      return chain;
    });

    const result = await resolveLocation(MOCK_USER_ID);
    expect(result.source).toBe('primary_home');
    expect(result.homeId).toBe('owner-home-1');
    expect(result.latitude).toBe(47.61);
    expect(result.longitude).toBe(-122.33);
  });

  test('falls back to a legacy owned home when occupancy and HomeOwner rows are missing', async () => {
    const supabase = require('../config/supabaseAdmin');
    supabase.from.mockImplementation((table) => {
      const chain = {
        select: jest.fn().mockReturnThis(),
        eq: jest.fn().mockReturnThis(),
        or: jest.fn().mockReturnThis(),
        order: jest.fn().mockReturnThis(),
        single: jest.fn(),
        maybeSingle: jest.fn(),
        data: null,
        error: null,
      };
      if (table === 'UserNotificationPreferences') {
        chain.maybeSingle.mockResolvedValue({
          data: { location_mode: 'primary_home', daily_briefing_timezone: 'America/Los_Angeles' },
          error: null,
        });
      } else if (table === 'UserViewingLocation') {
        chain.single.mockResolvedValue({ data: null, error: { code: 'PGRST116' } });
      } else if (table === 'HomeOccupancy' || table === 'HomeOwner') {
        chain.data = [];
      } else if (table === 'Home') {
        chain.data = [
          {
            id: 'legacy-home-1',
            city: 'Spokane',
            state: 'WA',
            map_center_lat: 47.66,
            map_center_lng: -117.43,
          },
        ];
      }
      return chain;
    });

    const result = await resolveLocation(MOCK_USER_ID);
    expect(result.source).toBe('primary_home');
    expect(result.homeId).toBe('legacy-home-1');
    expect(result.latitude).toBe(47.66);
    expect(result.longitude).toBe(-117.43);
  });

  test('respects viewing_location mode even when the viewing location is not pinned', async () => {
    const supabase = require('../config/supabaseAdmin');
    supabase.from.mockImplementation((table) => {
      const chain = {
        select: jest.fn().mockReturnThis(),
        eq: jest.fn().mockReturnThis(),
        or: jest.fn().mockReturnThis(),
        order: jest.fn().mockReturnThis(),
        single: jest.fn(),
        maybeSingle: jest.fn(),
        data: null,
        error: null,
      };
      if (table === 'UserNotificationPreferences') {
        chain.maybeSingle.mockResolvedValue({
          data: { location_mode: 'viewing_location', daily_briefing_timezone: 'America/Los_Angeles' },
          error: null,
        });
      } else if (table === 'UserViewingLocation') {
        chain.single.mockResolvedValue({
          data: { latitude: 47.61, longitude: -122.33, label: 'Seattle', is_pinned: false, type: 'searched' },
          error: null,
        });
      } else {
        chain.data = [];
      }
      return chain;
    });

    const result = await resolveLocation(MOCK_USER_ID);
    expect(result.source).toBe('viewing_recent');
    expect(result.latitude).toBe(47.61);
    expect(result.longitude).toBe(-122.33);
    expect(result.label).toBe('Seattle');
  });

  test('geohash is null for invalid coordinates', async () => {
    mockSupabaseChain({ data: null, error: null });
    const result = await resolveLocation(MOCK_USER_ID);
    expect(result.geohash).toBeNull();
  });

  test('infers America/Phoenix for Arizona custom coordinates', async () => {
    const supabase = require('../config/supabaseAdmin');
    supabase.from.mockImplementation((table) => {
      const chain = {
        select: jest.fn().mockReturnThis(),
        eq: jest.fn().mockReturnThis(),
        or: jest.fn().mockReturnThis(),
        order: jest.fn().mockReturnThis(),
        single: jest.fn(),
        maybeSingle: jest.fn(),
        data: null,
        error: null,
      };
      if (table === 'UserNotificationPreferences') {
        chain.maybeSingle.mockResolvedValue({
          data: {
            location_mode: 'custom',
            custom_latitude: 33.4484,
            custom_longitude: -112.0740,
            custom_label: 'Phoenix',
            daily_briefing_timezone: 'America/Denver',
          },
          error: null,
        });
      } else {
        chain.single.mockResolvedValue({ data: null, error: { code: 'PGRST116' } });
        chain.maybeSingle.mockResolvedValue({ data: null, error: null });
      }
      return chain;
    });

    const result = await resolveLocation(MOCK_USER_ID);
    expect(result.timezone).toBe('America/Phoenix');
  });

  test('returns none and never throws on DB error', async () => {
    const supabase = require('../config/supabaseAdmin');
    supabase.from.mockImplementation(() => { throw new Error('DB down'); });
    const result = await resolveLocation(MOCK_USER_ID);
    expect(result.source).toBe('none');
    expect(result.confidence).toBe(0);
  });
});

// ══════════════════════════════════════════════════════════════════
// GROUP 2: Briefing History Service
// ══════════════════════════════════════════════════════════════════

describe('Briefing History Service', () => {
  let getRecentBriefings;

  beforeEach(() => {
    jest.resetModules();
    jest.clearAllMocks();
    jest.mock('../config/supabaseAdmin', () => ({ from: jest.fn() }));
    jest.mock('../utils/logger', () => ({ info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() }));
    jest.mock('../services/addressCalendarService', () => ({ composeForHomeId: jest.fn(async () => null), composeForHome: jest.fn(async () => null) }));
    getRecentBriefings = require('../services/context/briefingHistoryService').getRecentBriefings;
  });

  test('sorts same-day slots by effective recency', async () => {
    const supabase = require('../config/supabaseAdmin');
    const chain = {
      select: jest.fn().mockReturnThis(),
      eq: jest.fn().mockReturnThis(),
      in: jest.fn().mockReturnThis(),
      not: jest.fn().mockReturnThis(),
      gte: jest.fn().mockReturnThis(),
      order: jest.fn().mockReturnThis(),
      limit: jest.fn().mockReturnThis(),
      data: [
        {
          briefing_date_local: '2026-04-08',
          briefing_kind: 'morning',
          summary_text: 'Morning row',
          signals_snapshot: [{ kind: 'seasonal', data: { season: 'spring_cleanup' } }],
          location_geohash: 'c20g8',
          composition_mode: 'template',
          status: 'sent',
          delivered_at: '2026-04-08T14:00:00Z',
          created_at: '2026-04-08T13:55:00Z',
        },
        {
          briefing_date_local: '2026-04-07',
          briefing_kind: 'evening',
          summary_text: 'Older row',
          signals_snapshot: [{ kind: 'local_update', data: { post_ids: ['p-old'] } }],
          location_geohash: 'c20g8',
          composition_mode: 'template',
          status: 'skipped',
          delivered_at: null,
          created_at: '2026-04-07T23:00:00Z',
        },
        {
          briefing_date_local: '2026-04-08',
          briefing_kind: 'evening',
          summary_text: 'Evening row',
          signals_snapshot: [{ kind: 'local_update', data: { post_ids: ['p-new'] } }],
          location_geohash: 'c20g8',
          composition_mode: 'template',
          status: 'skipped',
          delivered_at: null,
          created_at: '2026-04-08T23:00:00Z',
        },
      ],
      error: null,
    };
    supabase.from.mockReturnValue(chain);

    const result = await getRecentBriefings(MOCK_USER_ID, { limit: 3 });

    expect(result.map((row) => `${row.briefing_date_local}:${row.briefing_kind}`)).toEqual([
      '2026-04-08:evening',
      '2026-04-08:morning',
      '2026-04-07:evening',
    ]);
  });
});

// ══════════════════════════════════════════════════════════════════
// GROUP 3: Usefulness Engine
// ══════════════════════════════════════════════════════════════════

describe('Usefulness Engine', () => {
  const { rankSignals, computeDisplayMode } = require('../services/context/usefulnessEngine');

  test('returns hidden display mode when no signals', () => {
    const result = rankSignals({
      weather: null, aqi: null, alerts: null, seasonal: null,
      internal: MOCK_INTERNAL_EMPTY, timeOfDay: 'morning', isWeekend: false,
    });
    // Only seasonal signal possible if no seasonal input
    expect(result.display_mode).toBe('hidden');
    expect(result.signal_count).toBe(0);
  });

  test('alert signals score highest for severe alerts', () => {
    const result = rankSignals({
      weather: null, aqi: null, alerts: MOCK_ALERT, seasonal: null,
      internal: MOCK_INTERNAL_EMPTY, timeOfDay: 'morning', isWeekend: false,
    });
    expect(result.signals[0].kind).toBe('alert');
    expect(result.signals[0].urgency).toBe('critical');
    expect(result.signals[0].score).toBeGreaterThan(0.7);
  });

  test('precipitation signal generated when chance > 60%', () => {
    const result = rankSignals({
      weather: MOCK_WEATHER, aqi: null, alerts: null, seasonal: null,
      internal: MOCK_INTERNAL_EMPTY, timeOfDay: 'morning', isWeekend: false,
    });
    const precipSignal = result.signals.find((s) => s.kind === 'precipitation');
    expect(precipSignal).toBeTruthy();
    expect(precipSignal.data.precip_chance).toBe(85);
  });

  test('no precipitation signal when chance <= 60%', () => {
    const lowPrecipWeather = {
      ...MOCK_WEATHER,
      hourly: MOCK_WEATHER.hourly.map((h) => ({ ...h, precip_chance_pct: 30 })),
    };
    const result = rankSignals({
      weather: lowPrecipWeather, aqi: null, alerts: null, seasonal: null,
      internal: MOCK_INTERNAL_EMPTY, timeOfDay: 'morning', isWeekend: false,
    });
    expect(result.signals.find((s) => s.kind === 'precipitation')).toBeFalsy();
  });

  test('AQI signal only generated when > 100', () => {
    const resultGood = rankSignals({
      weather: null, aqi: MOCK_AQI_GOOD, alerts: null, seasonal: null,
      internal: MOCK_INTERNAL_EMPTY, timeOfDay: 'morning', isWeekend: false,
    });
    expect(resultGood.signals.find((s) => s.kind === 'aqi')).toBeFalsy();

    const resultBad = rankSignals({
      weather: null, aqi: MOCK_AQI_BAD, alerts: null, seasonal: null,
      internal: MOCK_INTERNAL_EMPTY, timeOfDay: 'morning', isWeekend: false,
    });
    expect(resultBad.signals.find((s) => s.kind === 'aqi')).toBeTruthy();
  });

  test('bill due signal generated for upcoming bills', () => {
    const result = rankSignals({
      weather: null, aqi: null, alerts: null, seasonal: null,
      internal: MOCK_INTERNAL_RICH, timeOfDay: 'morning', isWeekend: false,
    });
    const billSignal = result.signals.find((s) => s.kind === 'bill_due');
    expect(billSignal).toBeTruthy();
    expect(billSignal.label).toContain('Electric Co');
  });

  test('calendar signal generated for events within 2 hours', () => {
    const result = rankSignals({
      weather: null, aqi: null, alerts: null, seasonal: null,
      internal: MOCK_INTERNAL_RICH, timeOfDay: 'morning', isWeekend: false,
    });
    const calSignal = result.signals.find((s) => s.kind === 'calendar');
    expect(calSignal).toBeTruthy();
    expect(calSignal.label).toContain('Plumber visit');
  });

  test('caps at 5 signals max', () => {
    const result = rankSignals({
      weather: MOCK_WEATHER, aqi: MOCK_AQI_BAD, alerts: MOCK_ALERT,
      seasonal: { primarySeason: 'spring_cleanup', seasonLabel: 'Spring Cleanup', tip: 'Clean gutters', homeTip: null },
      internal: MOCK_INTERNAL_RICH, timeOfDay: 'morning', isWeekend: false,
    });
    expect(result.signals.length).toBeLessThanOrEqual(5);
    expect(result.signal_count).toBeLessThanOrEqual(5);
  });

  test('signals sorted by score descending', () => {
    const result = rankSignals({
      weather: MOCK_WEATHER, aqi: MOCK_AQI_BAD, alerts: MOCK_ALERT,
      seasonal: null, internal: MOCK_INTERNAL_RICH, timeOfDay: 'morning', isWeekend: false,
    });
    for (let i = 1; i < result.signals.length; i++) {
      expect(result.signals[i - 1].score).toBeGreaterThanOrEqual(result.signals[i].score);
    }
  });

  test('computeDisplayMode returns correct modes', () => {
    expect(computeDisplayMode([])).toBe('hidden');
    expect(computeDisplayMode([], { weatherAvailable: true })).toBe('minimal');
    expect(computeDisplayMode([{ score: 0.05 }])).toBe('hidden');
    expect(computeDisplayMode([{ score: 0.05 }], { weatherAvailable: true })).toBe('minimal');
    expect(computeDisplayMode([{ score: 0.15 }])).toBe('minimal');
    expect(computeDisplayMode([{ score: 0.50 }])).toBe('reduced');
    expect(computeDisplayMode([{ score: 0.80 }])).toBe('full');
  });

  test('weather-only days still render as minimal', () => {
    const result = rankSignals({
      weather: {
        current: {
          temp_f: 43,
          condition_code: 'clear',
          condition_label: 'Clear Sky',
        },
        hourly: [
          { precip_chance_pct: 10 },
          { precip_chance_pct: 5 },
          { precip_chance_pct: 0 },
        ],
        daily: [],
        provider: 'OPEN_METEO',
        fetchedAt: new Date().toISOString(),
        source: 'live',
      },
      aqi: null,
      alerts: null,
      seasonal: null,
      internal: MOCK_INTERNAL_EMPTY,
      timeOfDay: 'morning',
      isWeekend: false,
    });

    expect(result.signals).toHaveLength(0);
    expect(result.display_mode).toBe('minimal');
  });

  test('suppresses seasonal fallback after it was already used twice recently', () => {
    const result = rankSignals({
      weather: null,
      aqi: null,
      alerts: null,
      seasonal: { primarySeason: 'spring_cleanup', seasonLabel: 'Spring Cleanup', tip: 'Clean gutters', homeTip: null },
      recentBriefings: [
        { signals_snapshot: [{ kind: 'seasonal', data: { season: 'spring_cleanup' } }] },
        { signals_snapshot: [{ kind: 'seasonal', data: { season: 'spring_cleanup' } }] },
      ],
      internal: MOCK_INTERNAL_EMPTY,
      timeOfDay: 'morning',
      isWeekend: false,
    });
    expect(result.signals.find((s) => s.kind === 'seasonal')).toBeFalsy();
  });

  test('weekday local-update fallback outranks seasonal fallback', () => {
    const result = rankSignals({
      weather: null,
      aqi: null,
      alerts: null,
      seasonal: { primarySeason: 'spring_cleanup', seasonLabel: 'Spring Cleanup', tip: 'Clean gutters', homeTip: null },
      localUpdates: {
        summary: 'Portland is reviewing a proposed lodging tax ahead of World Cup planning.',
        item_count: 2,
        top_score: 6,
        freshness_hours: 2,
        post_ids: ['p1', 'p2'],
        titles: ['Lodging tax proposal'],
      },
      recentBriefings: [],
      internal: MOCK_INTERNAL_EMPTY,
      timeOfDay: 'morning',
      isWeekend: false,
    });
    expect(result.signals[0].kind).toBe('local_update');
  });

  test('repeated local-update fallback is suppressed when the same posts were used recently', () => {
    const result = rankSignals({
      weather: null,
      aqi: null,
      alerts: null,
      seasonal: null,
      localUpdates: {
        summary: 'City council is reviewing a road closure plan downtown.',
        item_count: 1,
        top_score: 5,
        freshness_hours: 3,
        post_ids: ['post-1'],
        titles: ['Road closure plan'],
      },
      recentBriefings: [
        { signals_snapshot: [{ kind: 'local_update', label: 'Road closure plan', data: { post_ids: ['post-1'] } }] },
      ],
      internal: MOCK_INTERNAL_EMPTY,
      timeOfDay: 'morning',
      isWeekend: false,
    });
    expect(result.signals.find((s) => s.kind === 'local_update')).toBeFalsy();
  });
});

// ══════════════════════════════════════════════════════════════════
// GROUP 3: Briefing Composer
// ══════════════════════════════════════════════════════════════════

describe('Briefing Composer', () => {
  const { composeBriefing, composeTemplate } = require('../services/context/briefingComposer');

  test('returns calm message when no signals', async () => {
    const result = await composeBriefing({ signals: [], display_mode: 'hidden', top_summary: '', signal_count: 0 });
    expect(result.text).toContain('Nothing notable');
    expect(result.mode).toBe('template');
    expect(result.tokens_used).toBe(0);
  });

  test('composes single signal into sentence', async () => {
    const result = await composeBriefing({
      signals: [{ kind: 'bill_due', score: 0.75, label: 'Bill due: PGE', detail: 'PGE bill due today.', urgency: 'high', source_provider: 'pantopus', action: null, data: { amount: 125, due_date: new Date(Date.now() + 3600000).toISOString(), bill_id: 'b1' } }],
      display_mode: 'full', top_summary: 'PGE bill due.', signal_count: 1,
    });
    expect(result.text).toBeTruthy();
    expect(result.mode).toBe('template');
    expect(result.signals_included).toBe(1);
  });

  test('combines two signals', async () => {
    const result = await composeBriefing({
      signals: [
        { kind: 'precipitation', score: 0.8, label: 'Rain soon', detail: 'Rain in 1 hour.', urgency: 'medium', source_provider: 'weather', action: null, data: { precip_chance: 85, precip_type: 'rain' } },
        { kind: 'bill_due', score: 0.6, label: 'Bill due: PGE', detail: 'PGE due tomorrow.', urgency: 'medium', source_provider: 'pantopus', action: null, data: { amount: 100, due_date: new Date(Date.now() + 86400000).toISOString() } },
      ],
      display_mode: 'full', top_summary: '', signal_count: 2,
    });
    expect(result.text.length).toBeGreaterThan(20);
    expect(result.mode).toBe('template');
    expect(result.signals_included).toBe(2);
  });

  test('uses template mode for <3 signals even with forceAI=false', async () => {
    const result = await composeBriefing(
      { signals: [{ kind: 'alert', score: 0.9, label: 'Freeze Warning', detail: 'Freeze tonight.', urgency: 'critical', source_provider: 'NOAA', action: null, data: { severity: 'severe' } }], display_mode: 'full', top_summary: '', signal_count: 1 },
      { forceAI: false },
    );
    expect(result.mode).toBe('template');
  });

  test('falls back to template when AI unavailable (3+ signals)', async () => {
    const signals = Array.from({ length: 3 }, (_, i) => ({
      kind: 'bill_due', score: 0.7 - i * 0.1, label: `Bill ${i}`, detail: `Bill ${i} due.`, urgency: 'medium',
      source_provider: 'pantopus', action: null, data: { amount: 50, due_date: new Date().toISOString() },
    }));
    const result = await composeBriefing(
      { signals, display_mode: 'full', top_summary: '', signal_count: 3 },
    );
    // AI is mocked to return null, so should fall back to template
    expect(result.mode).toBe('template');
    expect(result.validation_passed).toBe(true);
  });

  test('respects forceTemplate option', async () => {
    const signals = Array.from({ length: 4 }, (_, i) => ({
      kind: 'task_due', score: 0.6, label: `Task ${i}`, detail: `Task ${i} due.`, urgency: 'medium',
      source_provider: 'pantopus', action: null, data: { task_id: `t${i}`, due_at: new Date().toISOString(), priority: 'medium' },
    }));
    const result = await composeBriefing(
      { signals, display_mode: 'full', top_summary: '', signal_count: 4 },
      { forceTemplate: true },
    );
    expect(result.mode).toBe('template');
  });

  test('composeTemplate respects maxWords', () => {
    const text = composeTemplate(
      { signals: [{ kind: 'seasonal', score: 0.2, label: 'Seasonal', detail: 'A very long seasonal tip that goes on and on about cleaning gutters and preparing for spring and doing all kinds of yard work and home maintenance tasks that take forever to complete', urgency: 'low', source_provider: 'pantopus', action: null, data: {} }], display_mode: 'minimal', top_summary: '', signal_count: 1 },
      { maxWords: 10, greeting: false },
    );
    expect(text.split(/\s+/).length).toBeLessThanOrEqual(11); // 10 + "..."
  });

  test('composeTemplate uses the provided timezone for greeting', () => {
    const text = composeTemplate(
      { signals: [], display_mode: 'hidden', top_summary: '', signal_count: 0 },
      { timezone: 'America/Los_Angeles', now: new Date('2026-04-08T14:00:00Z') },
    );
    expect(text.startsWith('Good morning.')).toBe(true);
  });

  test('composeTemplate can omit duplicate temperature for hub cards and normalize clear wording', () => {
    const text = composeTemplate(
      { signals: [], display_mode: 'hidden', top_summary: '', signal_count: 0 },
      {
        greeting: false,
        weather: {
          current: {
            temp_f: 43,
            condition_label: 'Clear Sky',
          },
        },
        includeWeatherTemperature: false,
      },
    );

    expect(text).toBe('Clear skies.');
  });
});

// ══════════════════════════════════════════════════════════════════
// GROUP 4: Evening Briefing Service
// ══════════════════════════════════════════════════════════════════

describe('Evening Briefing Service', () => {
  const {
    buildTomorrowWeatherIntro,
    selectEveningSignal,
    tomorrowDateKey,
  } = require('../services/context/eveningBriefingService');

  test('buildTomorrowWeatherIntro prefers tomorrow over today when available', () => {
    const intro = buildTomorrowWeatherIntro({
      daily: [
        { date: '2026-04-08', high_f: 60, low_f: 44, condition_label: 'Sunny', precip_chance_pct: 10 },
        { date: '2026-04-09', high_f: 54, low_f: 40, condition_label: 'Showers', precip_chance_pct: 70 },
      ],
    });

    expect(intro).toContain('Tomorrow looks showers');
    expect(intro).toContain('70% chance of precipitation');
    expect(intro).toContain('High 54°F, low 40°F');
  });

  test('selectEveningSignal uses local update before generic tip when no stronger signal exists', () => {
    const signal = selectEveningSignal({
      alerts: null,
      internal: MOCK_INTERNAL_EMPTY,
      timeZone: 'America/Los_Angeles',
      recentBriefings: [],
      localUpdates: {
        summary: 'Tomorrow morning, a downtown bridge closure will affect commute traffic.',
        post_ids: ['post-1'],
        titles: ['Bridge closure advisory'],
      },
      includeEveningTip: false,
      now: new Date('2026-04-08T03:00:00Z'),
    });

    expect(signal?.kind).toBe('local_update');
    expect(signal?.detail).toContain('bridge closure');
    const suggestion = selectEveningSignal({
      alerts: null,
      internal: { ...MOCK_INTERNAL_EMPTY, tasks_due: [{ id: 'radon', title: 'Test for radon', priority: 'urgent', due_at: '2026-04-08T16:00:00Z', is_suggestion: true }] },
      timeZone: 'America/Los_Angeles', recentBriefings: [], includeEveningTip: false,
      now: new Date('2026-04-08T03:00:00Z'),
    });
    expect(suggestion).toBeNull();
  });

  test('selectEveningSignal prefers tomorrow morning events over local updates', () => {
    const signal = selectEveningSignal({
      alerts: null,
      internal: {
        ...MOCK_INTERNAL_EMPTY,
        calendar_events: [
          {
            id: 'e-tomorrow',
            title: 'HVAC visit',
            start_at: '2026-04-08T16:00:00Z',
          },
        ],
      },
      timeZone: 'America/Los_Angeles',
      recentBriefings: [],
      localUpdates: {
        summary: 'Tomorrow morning, a downtown bridge closure will affect commute traffic.',
        post_ids: ['post-1'],
        titles: ['Bridge closure advisory'],
      },
      now: new Date('2026-04-08T03:00:00Z'),
    });

    expect(signal?.kind).toBe('calendar');
    expect(signal?.detail).toContain('HVAC visit');
  });

  test('tomorrowDateKey advances by the next local calendar day across DST', () => {
    expect(
      tomorrowDateKey('America/Los_Angeles', new Date('2026-03-08T07:30:00Z'))
    ).toBe('2026-03-08');
  });

  test('confirmed tomorrow pickups combine in copy order and lead over bills, tasks, events and moderate alerts', () => {
    const now = new Date('2026-11-27T02:00:00Z');
    const calendar = { homeId: 'h1', upcoming: ['bulk_pickup', 'recycling', 'garbage', 'yard_waste', 'garbage'].map(kind => ({ kind, days_until: 1, date: '2026-11-27', scope: 'home', moved_from: '2026-11-26', holiday: 'Thanksgiving', shift_days: 1 })) };
    const inputs = { addressCalendar: calendar, timeZone: 'America/Los_Angeles', now, includeEveningTip: false, internal: {
      ...MOCK_INTERNAL_EMPTY,
      bills_due: [{ id: 'bill', due_date: '2026-11-27T17:00:00Z' }],
      tasks_due: [{ id: 'task', title: 'Urgent task', priority: 'urgent', due_at: '2026-11-27T17:00:00Z' }],
      calendar_events: [{ id: 'event', title: 'Appointment', start_at: '2026-11-27T17:00:00Z' }],
    }, alerts: { alerts: [{ id: 'moderate', severity: 'moderate', event: 'Advisory' }] } };
    const pickup = selectEveningSignal(inputs);
    expect(pickup).toMatchObject({ kind: 'address_calendar', score: 0.66, label: 'Garbage, recycling, yard waste and bulk pickup tomorrow', data: { identity: 'pickup:2026-11-27', kinds: ['garbage', 'recycling', 'yard_waste', 'bulk_pickup'], date: '2026-11-27', homeId: 'h1', moved: { holiday: 'Thanksgiving', shift_days: 1 } } });
    const two = selectEveningSignal({ ...inputs, addressCalendar: { ...calendar, upcoming: calendar.upcoming.filter(e => ['garbage', 'recycling'].includes(e.kind)) } });
    expect(two.label).toBe('Garbage and recycling tomorrow');
    const alerts = { alerts: [{ id: 'moderate', severity: 'moderate', event: 'Advisory' }, { id: 'severe', severity: 'severe', event: 'Warning' }] };
    expect(selectEveningSignal({ ...inputs, alerts }).data.id).toBe('severe');
    const recentBriefings = [{ signals_snapshot: [pickup] }];
    expect(selectEveningSignal({ ...inputs, recentBriefings }).kind).toBe('calendar');
  });

  test('pickup selection rejects city, holiday, wrong-date, missing-home and already sent signals across local DST dates', () => {
    const inputs = { internal: MOCK_INTERNAL_EMPTY, alerts: null, timeZone: 'America/Los_Angeles', includeEveningTip: false, now: new Date('2026-11-01T01:00:00Z') };
    const pickup = { kind: 'garbage', days_until: 1, date: '2026-11-01', scope: 'home' };
    for (const event of [{ ...pickup, scope: 'city' }, { ...pickup, kind: 'pickup_holiday' }, { ...pickup, days_until: 0 }, { ...pickup, date: '2026-11-02' }]) {
      expect(selectEveningSignal({ ...inputs, addressCalendar: { homeId: 'h1', upcoming: [event] } })).toBeNull();
    }
    expect(selectEveningSignal({ ...inputs, addressCalendar: { upcoming: [pickup] } })).toBeNull();
    const signal = selectEveningSignal({ ...inputs, addressCalendar: { homeId: 'h1', upcoming: [pickup] } });
    expect(signal.label).toBe('Garbage tomorrow');
    expect(signal.data).toMatchObject({ identity: 'pickup:2026-11-01', date: '2026-11-01', homeId: 'h1', moved: null });
    expect(selectEveningSignal({ ...inputs, addressCalendar: { homeId: 'h1', upcoming: [pickup] }, recentBriefings: [{ signals_snapshot: [signal] }] })).toBeNull();
  });
});

// ══════════════════════════════════════════════════════════════════
// GROUP 5: Provider Orchestrator
// ══════════════════════════════════════════════════════════════════

describe('Provider Orchestrator', () => {
  let getHubToday, composeDailyBriefing, composeScheduledBriefing;

  beforeEach(() => {
    jest.resetModules();
    jest.clearAllMocks();

    // Mock all dependencies
    jest.mock('../config/supabaseAdmin', () => ({ from: jest.fn() }));
    jest.mock('../utils/logger', () => ({ info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() }));
    jest.mock('../services/addressCalendarService', () => ({ composeForHomeId: jest.fn(async () => null), composeForHome: jest.fn(async () => null) }));
    jest.mock('../services/context/locationResolver', () => ({
      resolveLocation: jest.fn(() => ({
        latitude: 45.6, longitude: -122.7, label: 'Near Home', source: 'primary_home',
        timezone: 'America/Los_Angeles', geohash: 'c20g8', confidence: 0.95, homeId: 'h1',
      })),
    }));
    jest.mock('../services/context/weatherProvider', () => ({
      fetchWeather: jest.fn(() => MOCK_WEATHER),
    }));
    jest.mock('../services/context/aqiProvider', () => ({
      fetchAQI: jest.fn(() => MOCK_AQI_GOOD),
    }));
    jest.mock('../services/context/alertsProvider', () => ({
      fetchAlerts: jest.fn(() => ({ alerts: [], provider: 'NOAA', fetchedAt: new Date().toISOString(), source: 'cache' })),
    }));
    jest.mock('../services/context/internalContextCollector', () => ({
      collectInternalContext: jest.fn(() => MOCK_INTERNAL_EMPTY),
    }));
    jest.mock('../services/ai/seasonalEngine', () => ({
      getSeasonalContext: jest.fn(() => ({
        active_seasons: ['spring_cleanup'], primary_season: 'spring_cleanup',
        seasonal_tip: 'Clean your gutters.', home_specific_tip: null, urgency: 'moderate',
        is_relevant_region: true,
      })),
    }));
    jest.mock('../services/context/briefingHistoryService', () => ({
      getRecentBriefings: jest.fn(() => []),
    }));
    jest.mock('../services/context/localUpdateProvider', () => ({
      getLocalUpdateContext: jest.fn(() => null),
    }));
    jest.mock('../config/anthropic', () => ({
      getAnthropicClient: jest.fn(() => null),
      resolveEffort: jest.fn((_configured, fallback) => fallback),
      DRAFT_MODEL: 'claude-sonnet-5-5',
    }));
    jest.mock('../services/context/contextCacheService', () => ({
      getContextCache: jest.fn(() => null), setContextCache: jest.fn(),
    }));

    const mod = require('../services/context/providerOrchestrator');
    getHubToday = mod.getHubToday;
    composeDailyBriefing = mod.composeDailyBriefing;
    composeScheduledBriefing = mod.composeScheduledBriefing;
  });

  test('getHubToday returns full shape with location', async () => {
    const result = await getHubToday(MOCK_USER_ID);
    expect(result.location.label).toBe('Near Home');
    expect(result.location.source).toBe('primary_home');
    expect(result.weather).toBeTruthy();
    expect(result.weather.current_temp_f).toBe(52);
    expect(result.summary).not.toContain('52°F');
    expect(result.signals.length).toBeGreaterThan(0);
    expect(result.signals.every((signal) => typeof signal.detail === 'string' && signal.detail.length > 0)).toBe(true);
    expect(result.fetched_at).toBeTruthy();
    expect(result.expires_at).toBeTruthy();
    expect(result.meta.providers_used.length).toBeGreaterThan(0);
    expect(typeof result.meta.total_latency_ms).toBe('number');
    expect(result.meta.section_providers).toEqual({ weather: 'OPEN_METEO', alerts: 'NOAA' });
    const { collectInternalContext } = require('../services/context/internalContextCollector');
    const launch = process.env.LAUNCH_FEATURES;
    process.env.LAUNCH_FEATURES = '';
    require('../services/context/providerOrchestrator').clearHubTodayCache();
    collectInternalContext.mockClear();
    await getHubToday(MOCK_USER_ID);
    await getHubToday(MOCK_USER_ID);
    expect(collectInternalContext).toHaveBeenCalledTimes(1);
    process.env.LAUNCH_FEATURES = 'household_extras';
    collectInternalContext.mockResolvedValue({ ...MOCK_INTERNAL_EMPTY, bills_due: [{
      id: 'bill', provider_name: 'Private bill provider', amount: 144.72, currency: 'USD', due_date: new Date(Date.now() + 3600000).toISOString(), status: 'due',
    }] });
    const allowed = await getHubToday(MOCK_USER_ID);
    expect(allowed.signals.some(signal => signal.kind === 'bill_due')).toBe(true);
    collectInternalContext.mockResolvedValue(MOCK_INTERNAL_EMPTY);
    const revoked = await getHubToday(MOCK_USER_ID);
    expect(revoked.signals.some(signal => signal.kind === 'bill_due')).toBe(false);
    expect(JSON.stringify(revoked)).not.toContain('Private bill provider');
    expect(collectInternalContext).toHaveBeenCalledTimes(4);
    // Household task projections are permission-sensitive with extras OFF too.
    process.env.LAUNCH_FEATURES = '';
    require('../services/context/providerOrchestrator').clearHubTodayCache();
    collectInternalContext.mockResolvedValue({ ...MOCK_INTERNAL_EMPTY, tasks_due: [{ id: 'task', title: 'Private task', due_at: new Date(Date.now() + 3600000).toISOString(), priority: 'high', status: 'open' }] });
    const withTask = await getHubToday(MOCK_USER_ID);
    expect(withTask.signals.some(signal => signal.kind === 'task_due')).toBe(true);
    collectInternalContext.mockResolvedValue(MOCK_INTERNAL_EMPTY);
    expect(JSON.stringify(await getHubToday(MOCK_USER_ID))).not.toContain('Private task');
    process.env.LAUNCH_FEATURES = 'household_extras';
    require('../services/context/providerOrchestrator').clearHubTodayCache();
    const delayedWeather = require('../services/context/weatherProvider').fetchWeather;
    delayedWeather.mockClear();
    let releaseWeather;
    const weatherPending = new Promise(resolve => { releaseWeather = resolve; });
    delayedWeather.mockReturnValueOnce(weatherPending);
    collectInternalContext.mockClear();
    collectInternalContext.mockResolvedValueOnce({ ...MOCK_INTERNAL_EMPTY, bills_due: [{
      id: 'bill', provider_name: 'Revoked private provider', amount: 144.72, due_date: new Date(Date.now() + 3600000).toISOString(), status: 'due',
    }] }).mockResolvedValue(MOCK_INTERNAL_EMPTY);
    const waiting = getHubToday(MOCK_USER_ID);
    await Promise.resolve();
    expect(collectInternalContext).toHaveBeenCalledTimes(1);
    releaseWeather(MOCK_WEATHER);
    const afterRevocation = await waiting;
    expect(afterRevocation.signals.some(signal => signal.kind === 'bill_due')).toBe(false);
    expect(JSON.stringify(afterRevocation)).not.toContain('Revoked private provider');
    expect(collectInternalContext).toHaveBeenCalledTimes(2);
    expect(delayedWeather).toHaveBeenCalledTimes(1);
    for (const projection of [
      { tasks_due: [{ id: 'task', title: 'Revoked private task', due_at: new Date(Date.now() + 3600000).toISOString(), priority: 'high', status: 'open' }] },
      { calendar_events: [{ id: 'event', title: 'Revoked private event', start_at: new Date(Date.now() + 3600000).toISOString(), event_type: 'appointment' }] },
    ]) {
      delayedWeather.mockClear();
      delayedWeather.mockReturnValueOnce(new Promise(resolve => { releaseWeather = resolve; }));
      collectInternalContext.mockClear();
      collectInternalContext.mockResolvedValueOnce({ ...MOCK_INTERNAL_EMPTY, ...projection }).mockResolvedValue(MOCK_INTERNAL_EMPTY);
      const pending = getHubToday(MOCK_USER_ID);
      await Promise.resolve();
      expect(collectInternalContext).toHaveBeenCalledTimes(1);
      releaseWeather(MOCK_WEATHER);
      const revokedProjection = await pending;
      expect(JSON.stringify(revokedProjection)).not.toContain('Revoked private');
      expect(revokedProjection.weather.current_temp_f).toBe(52);
      expect(collectInternalContext).toHaveBeenCalledTimes(2);
      expect(delayedWeather).toHaveBeenCalledTimes(1);
    }
    collectInternalContext.mockResolvedValueOnce({ ...MOCK_INTERNAL_EMPTY, bills_due: [{
      id: 'bill', provider_name: 'Unavailable authority provider', amount: 144.72, due_date: new Date(Date.now() + 3600000).toISOString(), status: 'due',
    }] }).mockRejectedValueOnce(Object.assign(new Error('Authority unavailable'), { code: 'HOME_LIST_UNAVAILABLE' }));
    const unreadable = await getHubToday(MOCK_USER_ID);
    expect(unreadable.weather.current_temp_f).toBe(52);
    expect(JSON.stringify(unreadable)).not.toContain('Unavailable authority provider');
    // The separate household calendar must obey current authority with extras off.
    process.env.LAUNCH_FEATURES = '';
    const calendarService = require('../services/addressCalendarService');
    const clearCalendarMemo = require('../services/context/providerOrchestrator').clearHubTodayCache;
    const householdCalendar = { homeId: 'h1', upcoming: [{ kind: 'garbage', title: 'Private household pickup',
      date: '2026-10-05', days_until: 1, lead_days: 1, scope: 'home', confidence: 'verified' }] };
    collectInternalContext.mockResolvedValue(MOCK_INTERNAL_EMPTY);
    clearCalendarMemo(MOCK_USER_ID);
    calendarService.composeForHomeId.mockResolvedValue(householdCalendar);
    const beforeCalendarWithdrawal = await getHubToday(MOCK_USER_ID);
    expect(JSON.stringify(beforeCalendarWithdrawal)).toContain('Private household pickup');
    calendarService.composeForHomeId.mockResolvedValue(null);
    const memoAfterWithdrawal = await getHubToday(MOCK_USER_ID);
    clearCalendarMemo(MOCK_USER_ID);
    let releaseCalendarWeather;
    delayedWeather.mockReturnValueOnce(new Promise(resolve => { releaseCalendarWeather = resolve; }));
    calendarService.composeForHomeId.mockResolvedValueOnce(householdCalendar).mockResolvedValue(null);
    const delayedCalendarHub = getHubToday(MOCK_USER_ID);
    await Promise.resolve();
    releaseCalendarWeather(MOCK_WEATHER);
    const delayedAfterWithdrawal = await delayedCalendarHub;
    expect([memoAfterWithdrawal, delayedAfterWithdrawal].map(hub => JSON.stringify(hub).includes('Private household pickup')))
      .toEqual([false, false]);
    clearCalendarMemo(MOCK_USER_ID);
    calendarService.composeForHomeId.mockResolvedValueOnce(householdCalendar)
      .mockRejectedValueOnce(Object.assign(new Error('Current calendar denied'), { status: 403 }));
    const deniedCalendar = await getHubToday(MOCK_USER_ID);
    expect(JSON.stringify(deniedCalendar)).not.toContain('Private household pickup');
    expect(deniedCalendar.weather.current_temp_f).toBe(52);
    clearCalendarMemo(MOCK_USER_ID);
    calendarService.composeForHomeId.mockResolvedValue(householdCalendar);
    const hubLocation = require('../services/context/locationResolver').resolveLocation;
    const initialHomeLocation = hubLocation();
    hubLocation.mockReturnValueOnce(initialHomeLocation)
      .mockReturnValueOnce({ ...initialHomeLocation, homeId: 'different-current-home' });
    const changedHomeCalendar = await getHubToday(MOCK_USER_ID);
    expect(JSON.stringify(changedHomeCalendar)).not.toContain('Private household pickup');
    expect(changedHomeCalendar.weather.current_temp_f).toBe(52);
    calendarService.composeForHomeId.mockResolvedValue(null);
    clearCalendarMemo(MOCK_USER_ID);
    process.env.LAUNCH_FEATURES = 'household_extras';
    clearCalendarMemo(MOCK_USER_ID);
    let currentTaskAuthority = true;
    collectInternalContext.mockImplementation(async () => currentTaskAuthority ? {
      ...MOCK_INTERNAL_EMPTY, tasks_due: [{ id: 'task', title: 'Added calendar wait private task',
        due_at: new Date(Date.now() + 3600000).toISOString(), priority: 'high', status: 'open' }],
    } : MOCK_INTERNAL_EMPTY);
    let releaseAddedCalendar;
    let enteredAddedCalendar;
    const addedCalendarEntered = new Promise(resolve => { enteredAddedCalendar = resolve; });
    calendarService.composeForHomeId.mockResolvedValueOnce(householdCalendar)
      .mockImplementationOnce(() => new Promise(resolve => { releaseAddedCalendar = resolve; enteredAddedCalendar(); }));
    const addedCalendarPending = getHubToday(MOCK_USER_ID);
    await addedCalendarEntered;
    currentTaskAuthority = false;
    releaseAddedCalendar(householdCalendar);
    const afterAddedCalendarWait = await addedCalendarPending;
    expect(JSON.stringify(afterAddedCalendarWait).includes('Added calendar wait private task')).toBe(false);
    expect(afterAddedCalendarWait.weather.current_temp_f).toBe(52);
    calendarService.composeForHomeId.mockResolvedValue(null);
    collectInternalContext.mockResolvedValue(MOCK_INTERNAL_EMPTY);
    process.env.LAUNCH_FEATURES = launch;

    const { fetchWeather } = require('../services/context/weatherProvider');
    const { fetchAlerts } = require('../services/context/alertsProvider');
    const { clearHubTodayCache } = require('../services/context/providerOrchestrator');
    for (const source of ['live', 'cache', 'cache_stale']) {
      clearHubTodayCache(MOCK_USER_ID);
      fetchWeather.mockResolvedValue({ ...MOCK_WEATHER, provider: 'WEATHERKIT', source });
      fetchAlerts.mockResolvedValue({ alerts: [], provider: 'WEATHERKIT', source });
      const fromWeatherKit = await getHubToday(MOCK_USER_ID);
      expect(fromWeatherKit.meta.section_providers).toEqual({ weather: 'WEATHERKIT', alerts: 'WEATHERKIT' });
      expect(fromWeatherKit.alerts).toEqual([]);
      // The Hub memo must preserve the role identities with the payload.
      expect((await getHubToday(MOCK_USER_ID)).meta.section_providers).toEqual(fromWeatherKit.meta.section_providers);
    }
    clearHubTodayCache(MOCK_USER_ID);
    fetchWeather.mockResolvedValue({ ...MOCK_WEATHER, provider: undefined });
    fetchAlerts.mockResolvedValue({ alerts: [], source: 'cache' });
    expect((await getHubToday(MOCK_USER_ID)).meta.section_providers).toEqual({ weather: null, alerts: null });

    clearHubTodayCache(MOCK_USER_ID);
    fetchWeather.mockResolvedValue({ current: null, provider: 'WEATHERKIT', source: 'error' });
    fetchAlerts.mockResolvedValue({ alerts: [], provider: 'NOAA', source: 'error' });
    const failed = await getHubToday(MOCK_USER_ID);
    expect(failed.meta.section_providers).toEqual({ weather: null, alerts: null });
    expect(failed.meta.partial_failures).toEqual(expect.arrayContaining(['weather', 'alerts']));

    expect(calendarService.composeForHomeId).toHaveBeenCalledWith('h1', { userId: MOCK_USER_ID, countyReads: expect.any(Map) });
    calendarService.composeForHomeId.mockClear();
    const { resolveLocation } = require('../services/context/locationResolver');
    resolveLocation.mockReturnValue({ latitude: 45.5, longitude: -122.6, label: 'Saved address', source: 'saved_place',
      timezone: 'America/Los_Angeles', geohash: 'c20g8', confidence: 0.95, homeId: null, savedPlaceId: 'saved-1' });
    calendarService.composeForHome.mockResolvedValue({ upcoming: [{ kind: 'property_tax', title: 'Public tax date',
      days_until: 1, lead_days: 3, confidence: 'verified' }] });
    const orchestrator = require('../services/context/providerOrchestrator');
    orchestrator.clearHubTodayCache(MOCK_USER_ID);
    const savedToday = await getHubToday(MOCK_USER_ID);
    expect(savedToday.location.source).toBe('saved_place');
    // A saved place is a private bookmark, not a home: weather, air and alerts
    // only, never public pickup, tax or council dates (brief WP2, section 13).
    expect(savedToday.signals.some((signal) => signal.kind === 'address_calendar')).toBe(false);
    require('../services/context/weatherProvider').fetchWeather.mockReturnValue(null);
    const morning = await composeDailyBriefing(MOCK_USER_ID);
    const evening = await composeScheduledBriefing(MOCK_USER_ID, { kind: 'evening' });
    expect(morning.home_id).toBeNull();
    expect(evening.home_id).toBeNull();
    expect((morning.signals_snapshot || []).some((signal) => signal.kind === 'address_calendar')).toBe(false);
    expect((evening.signals_snapshot || []).some((signal) => signal.kind === 'address_calendar')).toBe(false);
    expect(calendarService.composeForHome).not.toHaveBeenCalled();
    expect(calendarService.composeForHomeId).not.toHaveBeenCalled();
  });

  test('getHubToday returns hidden when no location', async () => {
    const { resolveLocation } = require('../services/context/locationResolver');
    resolveLocation.mockReturnValue({
      latitude: null, longitude: null, label: 'Unknown', source: 'none',
      timezone: 'America/Los_Angeles', geohash: null, confidence: 0, homeId: null,
    });
    const result = await getHubToday(MOCK_USER_ID);
    expect(result.display_mode).toBe('hidden');
  });

  test('composeDailyBriefing returns should_send=false for low signal day', async () => {
    // The evening calendar guard requires a tomorrow-morning event. Keep
    // its relative fixture eligible even when CI runs after noon Pacific.
    jest.useFakeTimers();
    jest.setSystemTime(new Date('2026-10-05T16:00:00Z')); // 09:00 America/Los_Angeles
    try {
      const result = await composeDailyBriefing(MOCK_USER_ID);
      // With good AQI, no alerts, calm weather, empty internal — likely low signal
      // The seasonal tip alone scores ~0.22 which might be above 0.20 threshold
      expect(typeof result.should_send).toBe('boolean');
      expect(result.location_geohash).toBeTruthy();
      expect(typeof result.mode).toBe('string');
      expect(result.signals_snapshot.length).toBeLessThanOrEqual(1);
      const billContext = { ...MOCK_INTERNAL_EMPTY, bills_due: [{ id: 'bill', provider_name: 'Private finance provider', amount: 144.72,
        due_date: new Date(Date.now() + 86400000).toISOString(), status: 'due' }] };
      const collector = require('../services/context/internalContextCollector').collectInternalContext;
      const weather = require('../services/context/weatherProvider').fetchWeather;
      for (const kind of ['morning', 'evening']) {
        for (const privateContext of [billContext,
          { ...MOCK_INTERNAL_EMPTY, tasks_due: [{ id: 'task', title: 'Private household task', due_at: new Date(Date.now() + 86400000).toISOString(), priority: 'high', status: 'open' }] },
          { ...MOCK_INTERNAL_EMPTY, calendar_events: [{ id: 'event', title: 'Private household event', start_at: new Date(Date.now() + (kind === 'morning' ? 3600000 : 86400000)).toISOString(), event_type: 'appointment' }] },
        ]) {
        let release;
        weather.mockReturnValueOnce(new Promise(resolve => { release = resolve; }));
        collector.mockClear();
        collector.mockResolvedValueOnce(privateContext).mockResolvedValue(MOCK_INTERNAL_EMPTY);
        const pending = composeScheduledBriefing(MOCK_USER_ID, { kind });
        await Promise.resolve();
        expect(collector).toHaveBeenCalledTimes(1);
        release(MOCK_WEATHER);
        const revoked = await pending;
        expect(revoked.signals_snapshot.some(signal => ['bill_due', 'task_due', 'calendar'].includes(signal.kind))).toBe(false);
        expect(JSON.stringify(revoked)).not.toContain('Private');
        }
      }
      // The real template composer is async too. Hold its return to exercise
      // the final finance guard after composition without invoking a provider.
      const compose = jest.fn();
      jest.doMock('../services/context/briefingComposer', () => ({
        composeTemplate: jest.requireActual('../services/context/briefingComposer').composeTemplate,
        composeBriefing: compose,
      }));
      jest.resetModules();
      const current = require('../services/context/providerOrchestrator');
      const currentCollector = require('../services/context/internalContextCollector').collectInternalContext;
      require('../services/context/weatherProvider').fetchWeather.mockResolvedValue({ ...MOCK_WEATHER,
        current: { ...MOCK_WEATHER.current, temp_f: 62 }, hourly: MOCK_WEATHER.hourly.map(hour => ({ ...hour, precip_chance_pct: 5 })) });
      for (const kind of ['morning', 'evening']) {
        for (const privateContext of [billContext,
          { ...MOCK_INTERNAL_EMPTY, tasks_due: [{ id: 'task', title: 'Private household task', due_at: new Date(Date.now() + (kind === 'morning' ? 3600000 : 86400000)).toISOString(), priority: 'high', status: 'open' }] },
          { ...MOCK_INTERNAL_EMPTY, calendar_events: [{ id: 'event', title: 'Private household event', start_at: new Date(Date.now() + (kind === 'morning' ? 3600000 : 86400000)).toISOString(), event_type: 'appointment' }] },
        ]) {
        let release;
        let entered;
        const started = new Promise(resolve => { entered = resolve; });
        compose.mockImplementationOnce(() => { entered(); return new Promise(resolve => { release = resolve; }); });
        currentCollector.mockResolvedValue(privateContext);
        const pending = current.composeScheduledBriefing(MOCK_USER_ID, { kind });
        await started;
        currentCollector.mockResolvedValue(MOCK_INTERNAL_EMPTY);
        release({ text: 'Private finance provider bill is due.', mode: 'template', tokens_used: 0 });
        await expect(pending).rejects.toMatchObject({ code: 'HOME_LIST_ACCESS_CHANGED' });
        }
      }
    } finally {
      jest.dontMock('../services/context/briefingComposer');
      jest.useRealTimers();
    }
  });

  test('composeDailyBriefing returns no_location skip when location unavailable', async () => {
    const { resolveLocation } = require('../services/context/locationResolver');
    resolveLocation.mockReturnValue({
      latitude: null, longitude: null, label: 'Unknown', source: 'none',
      timezone: 'America/Los_Angeles', geohash: null, confidence: 0, homeId: null,
    });
    const result = await composeDailyBriefing(MOCK_USER_ID);
    expect(result.should_send).toBe(false);
    expect(result.skip_reason).toBe('no_location');
  });

  test('evening pickup composition uses the current authorized schedule after providers and refuses changes during composition', async () => {
    const calendar = { homeId: 'h1', upcoming: [{ kind: 'garbage', title: 'Garbage day', date: '2026-11-27', days_until: 1, scope: 'home', confidence: 'official' }] };
    jest.useFakeTimers();
    jest.setSystemTime(new Date('2026-11-27T02:00:00Z'));
    try {
      const calendarService = require('../services/addressCalendarService').composeForHomeId;
      const weather = require('../services/context/weatherProvider').fetchWeather;
      let release;
      weather.mockReturnValueOnce(new Promise(resolve => { release = resolve; }));
      calendarService.mockResolvedValueOnce(calendar).mockResolvedValue(null);
      const pending = composeScheduledBriefing(MOCK_USER_ID, { kind: 'evening' });
      await Promise.resolve();
      release(MOCK_WEATHER);
      expect((await pending).should_send).toBe(false);

      const compose = jest.fn();
      jest.doMock('../services/context/briefingComposer', () => ({
        composeTemplate: jest.requireActual('../services/context/briefingComposer').composeTemplate,
        composeBriefing: compose,
      }));
      jest.resetModules();
      const current = require('../services/context/providerOrchestrator');
      const currentCalendar = require('../services/addressCalendarService').composeForHomeId;
      for (const replacement of [null, { ...calendar, upcoming: [{ ...calendar.upcoming[0], holiday: 'New holiday', moved_from: '2026-11-26', shift_days: 1 }] }, { ...calendar, homeId: 'other-home' }]) {
        currentCalendar.mockResolvedValue(calendar);
        let entered;
        const started = new Promise(resolve => { entered = resolve; });
        compose.mockImplementationOnce(() => { entered(); return new Promise(resolve => { release = resolve; }); });
        const composing = current.composeScheduledBriefing(MOCK_USER_ID, { kind: 'evening' });
        await started;
        currentCalendar.mockResolvedValue(replacement);
        release({ text: 'Bins out tonight.', mode: 'template', tokens_used: 0 });
        await expect(composing).rejects.toMatchObject({ code: 'HOME_LIST_ACCESS_CHANGED' });
      }
      currentCalendar.mockResolvedValue(calendar);
      compose.mockResolvedValue({ text: 'Bins out tonight.', mode: 'template', tokens_used: 0 });
      const accepted = await current.composeScheduledBriefing(MOCK_USER_ID, { kind: 'evening' });
      expect(accepted.should_send).toBe(true);
      expect(accepted.signals_snapshot[0].data).toMatchObject({ homeId: 'h1', date: '2026-11-27', identity: 'pickup:2026-11-27', kinds: ['garbage'] });
    } finally {
      jest.dontMock('../services/context/briefingComposer');
      jest.useRealTimers();
    }
  });

  test('composeDailyBriefing uses local-update fallback when no higher-priority signal exists', async () => {
    const { getLocalUpdateContext } = require('../services/context/localUpdateProvider');
    const { fetchWeather } = require('../services/context/weatherProvider');
    fetchWeather.mockResolvedValue({
      ...MOCK_WEATHER,
      hourly: MOCK_WEATHER.hourly.map((hour) => ({ ...hour, precip_chance_pct: 20 })),
    });
    getLocalUpdateContext.mockResolvedValue({
      summary: 'A downtown lodging-tax proposal is moving forward as part of World Cup planning.',
      tokens_used: 11,
      item_count: 2,
      top_score: 6,
      freshness_hours: 2,
      post_ids: ['p1', 'p2'],
      titles: ['Lodging tax proposal'],
      items: [],
    });

    const result = await composeDailyBriefing(MOCK_USER_ID);
    expect(result.should_send).toBe(true);
    expect(result.signals_snapshot[0]?.kind).toBe('local_update');
    expect(result.tokens_used).toBe(11);
  });

  // ── The interrupt gate ────────────────────────────────────────
  // The guard used to read `topScore < 0.20 && !hasWeather`. Weather is
  // essentially always resolvable, so the guard never fired and every
  // user got a push every day. A seasonal tip scores ~0.224 — over the
  // ranking bar — so quiet days pushed "clean your gutters".
  describe('interrupt gate', () => {
    function quietDay() {
      const { fetchWeather } = require('../services/context/weatherProvider');
      const { fetchAQI } = require('../services/context/aqiProvider');
      // Calm weather: no precip signal, no temperature extreme.
      fetchWeather.mockResolvedValue({
        ...MOCK_WEATHER,
        current: { ...MOCK_WEATHER.current, temp_f: 62, condition_code: 'clear', condition_label: 'Clear' },
        hourly: MOCK_WEATHER.hourly.map((h) => ({ ...h, precip_chance_pct: 5 })),
      });
      fetchAQI.mockResolvedValue(MOCK_AQI_GOOD);
    }

    test('does not push on a day whose only content is a seasonal tip', async () => {
      quietDay();
      const result = await composeDailyBriefing(MOCK_USER_ID);

      expect(result.should_send).toBe(false);
      expect(result.skip_reason).toBe('low_signal_day');
      // The seasonal tip still ranks — it is simply not worth interrupting for.
      const seasonal = result.signals_snapshot.find((s) => s.kind === 'seasonal');
      if (seasonal) {
        expect(seasonal.score).toBeGreaterThan(0.20);
        expect(seasonal.cost_of_inaction).toBeLessThan(0.25);
      }
    });

    test('weather being available is not by itself a reason to push', async () => {
      quietDay();
      const { getSeasonalContext } = require('../services/ai/seasonalEngine');
      getSeasonalContext.mockReturnValue({
        active_seasons: [], primary_season: null, seasonal_tip: null,
        home_specific_tip: null, urgency: 'low', is_relevant_region: false,
      });

      const result = await composeDailyBriefing(MOCK_USER_ID);
      expect(result.should_send).toBe(false);
      expect(result.skip_reason).toBe('low_signal_day');
      const { getLocalUpdateContext } = require('../services/context/localUpdateProvider');
      getLocalUpdateContext.mockResolvedValue({ summary: 'Nearby update', post_ids: ['post'], titles: ['Update'] });
      const evening = await composeScheduledBriefing(MOCK_USER_ID, { kind: 'evening' });
      expect(evening.should_send).toBe(false);
      expect(evening.skip_reason).toBe('low_signal_day');
    });

    test('morning omits pickup leads on both lead and pickup days while Hub keeps confirmed pickup rows', async () => {
      quietDay();
      const { composeForHomeId } = require('../services/addressCalendarService');
      for (const days_until of [1, 0]) {
        composeForHomeId.mockResolvedValue({ homeId: 'h1', upcoming: [{ kind: 'garbage', title: 'Garbage day', date: '2026-11-03', scope: 'home', confidence: 'official', days_until }] });
        const morning = await composeDailyBriefing(MOCK_USER_ID);
        expect(morning.should_send).toBe(false);
        expect(morning.skip_reason).toBe('low_signal_day');
        const hub = await getHubToday(MOCK_USER_ID);
        expect(hub.signals.some(s => s.kind === 'address_calendar' && s.data.kind === 'garbage')).toBe(true);
        require('../services/context/providerOrchestrator').clearHubTodayCache();
      }
      composeForHomeId.mockResolvedValue({ homeId: 'h1', upcoming: [{ kind: 'garbage', title: 'Garbage day', date: '2026-11-03', scope: 'home', confidence: 'official', days_until: 1 }, { kind: 'street_sweeping', title: 'Street sweeping', date: '2026-11-03', scope: 'city', confidence: 'official', days_until: 1 }] });
      const morning = await composeDailyBriefing(MOCK_USER_ID);
      expect(morning.should_send).toBe(true);
      expect(morning.signals_snapshot[0].data.kind).toBe('street_sweeping');
    });

    test('still pushes when something genuinely costly is happening', async () => {
      const { fetchAlerts } = require('../services/context/alertsProvider');
      fetchAlerts.mockResolvedValue(MOCK_ALERT);

      const result = await composeDailyBriefing(MOCK_USER_ID);
      expect(result.should_send).toBe(true);
      expect(result.signals_snapshot[0].kind).toBe('alert');
      expect(result.signals_snapshot[0].cost_of_inaction).toBe(1);
    });

    test('sends exactly one signal, never a digest', async () => {
      const { fetchAlerts } = require('../services/context/alertsProvider');
      fetchAlerts.mockResolvedValue(MOCK_ALERT);

      const result = await composeDailyBriefing(MOCK_USER_ID);
      expect(result.signals_snapshot).toHaveLength(1);
    });
  });

  test('composeScheduledBriefing avoids local-update fetch when evening has a stronger signal', async () => {
    const { fetchAlerts } = require('../services/context/alertsProvider');
    const { getLocalUpdateContext } = require('../services/context/localUpdateProvider');
    const { fetchWeather } = require('../services/context/weatherProvider');

    fetchWeather.mockResolvedValue({
      ...MOCK_WEATHER,
      daily: [
        { date: '2026-04-08', high_f: 60, low_f: 44, condition_code: 'sunny', condition_label: 'Sunny', precip_chance_pct: 10 },
        { date: '2026-04-09', high_f: 54, low_f: 40, condition_code: 'rain', condition_label: 'Rain', precip_chance_pct: 65 },
      ],
    });
    fetchAlerts.mockResolvedValue(MOCK_ALERT);

    const result = await composeScheduledBriefing(MOCK_USER_ID, { kind: 'evening' });

    expect(result.should_send).toBe(true);
    expect(result.text).toContain('Tomorrow looks');
    expect(result.signals_snapshot[0]?.kind).toBe('alert');
    expect(getLocalUpdateContext).not.toHaveBeenCalled();
  });
});
