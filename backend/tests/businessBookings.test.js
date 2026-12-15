// ============================================================
// TEST: Business Bookings pipeline + My businesses enrichment
//
// Drives the REAL Express handlers in routes/businesses.js via
// supertest (jest.config.js maps supabaseAdmin/verifyToken/logger to the
// in-memory mocks; checkBusinessPermission / writeAuditLog /
// getAllSeatsForUser are stubbed here). Binding to the production router
// means deleting or breaking a handler fails this suite.
//
// Covers:
//   1. POST /:businessId/catalog/:itemId/request — is the customer's
//      message in their chat with the business (the note's words and
//      truncation, said once a day, kind guard, 404 guard).
//   2. GET /:businessId/bookings — the business's Booking rows: permission gate (403 before query),
//      business scoping, status allowlist (invalid ignored).
//   3. GET /my-businesses — stats / team / verification enrichment, plus
//      graceful defaults when there are no seats / chats / bookings.
//
// NOTE: the in-memory mock's .order()/.limit() are no-ops, so created_at
// DESC ordering and the limit clamp are the real Postgres query's job and
// are not asserted here.
// ============================================================

jest.mock('../utils/businessPermissions', () => ({
  ...jest.requireActual('../utils/businessPermissions'),
  checkBusinessPermission: jest.fn(),
  writeAuditLog: jest.fn().mockResolvedValue(undefined),
}));
jest.mock('../utils/seatPermissions', () => ({
  ...jest.requireActual('../utils/seatPermissions'),
  getAllSeatsForUser: jest.fn(),
}));

const express = require('express');
const request = require('supertest');
const { resetTables, seedTable, getTable, setRpcMock } = require('./__mocks__/supabaseAdmin');
const { checkBusinessPermission } = require('../utils/businessPermissions');
const { getAllSeatsForUser } = require('../utils/seatPermissions');
const businessesRoutes = require('../routes/businesses');

const BIZ = 'biz-1';
const OTHER_BIZ = 'biz-2';
const CUSTOMER = 'cust-1';

function buildApp() {
  const app = express();
  app.use(express.json());
  app.use('/api/businesses', businessesRoutes);
  return app;
}

const recentISO = () => new Date(Date.now() - 2 * 24 * 60 * 60 * 1000).toISOString();
const oldISO = () => new Date(Date.now() - 30 * 24 * 60 * 60 * 1000).toISOString();

beforeEach(() => {
  resetTables();
  checkBusinessPermission.mockResolvedValue({ hasAccess: true, isOwner: true, roleBase: 'owner' });
  getAllSeatsForUser.mockResolvedValue([]);
});

// ── POST /:businessId/catalog/:itemId/request ────────────────

describe('Catalog booking request', () => {
  const ROOM = '5b0c2f64-6f1e-4b62-9d0a-2f6f3f1c9a10';
  function seedServiceItem(extra = {}) {
    seedTable('BusinessCatalogItem', [
      { id: 'item-1', business_user_id: BIZ, name: 'Deep Clean', description: 'Full home', kind: 'service', price_cents: 12000, price_unit: 'flat', status: 'active', ...extra },
    ]);
    seedTable('User', [{ id: BIZ, name: 'Sparkle Co', account_type: 'business' }]);
    seedTable('BusinessProfile', [{ business_user_id: BIZ, avg_response_minutes: 30, is_published: true }]);
    seedTable('ChatRoom', [{ id: ROOM, type: 'direct', is_active: true }]);
    seedTable('ChatMessage', []);
    setRpcMock(async () => ({ data: ROOM, error: null }));
  }

  test('is the customer\'s message to the business, with their note', async () => {
    seedServiceItem();
    const res = await request(buildApp())
      .post(`/api/businesses/${BIZ}/catalog/item-1/request`)
      .set('x-test-user-id', CUSTOMER)
      .send({ note: 'Tuesday please' });

    expect(res.status).toBe(201);
    expect(res.body.booking_id).toBeTruthy();
    expect(res.body.room_id).toBe(ROOM);
    expect(res.body.item_name).toBe('Deep Clean');
    expect(res.body.business_name).toBe('Sparkle Co');
    expect(res.body.avg_response_minutes).toBe(30);

    const rows = getTable('ChatMessage');
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      room_id: ROOM,
      user_id: CUSTOMER,
      type: 'text',
      message: "Hi! I'd like a quote for Deep Clean.\n\nTuesday please",
    });
  });

  test('truncates an over-long note to 1000 chars', async () => {
    seedServiceItem({ price_cents: null });
    const res = await request(buildApp())
      .post(`/api/businesses/${BIZ}/catalog/item-1/request`)
      .set('x-test-user-id', CUSTOMER)
      .send({ note: 'x'.repeat(1500) });

    expect(res.status).toBe(201);
    expect(getTable('ChatMessage')[0].message).toBe(`Hi! I'd like a quote for Deep Clean.\n\n${'x'.repeat(1000)}`);
  });

  test('no note → just what they ask for', async () => {
    seedServiceItem();
    await request(buildApp())
      .post(`/api/businesses/${BIZ}/catalog/item-1/request`)
      .set('x-test-user-id', CUSTOMER)
      .send({});
    expect(getTable('ChatMessage')[0].message).toBe("Hi! I'd like a quote for Deep Clean.");
  });

  test('rejects non-service/class items with 400 and says nothing', async () => {
    seedServiceItem({ kind: 'product' });
    const res = await request(buildApp())
      .post(`/api/businesses/${BIZ}/catalog/item-1/request`)
      .set('x-test-user-id', CUSTOMER)
      .send({});
    expect(res.status).toBe(400);
    expect(getTable('ChatMessage') || []).toHaveLength(0);
  });

  test('missing/inactive item → 404 and says nothing', async () => {
    seedTable('BusinessCatalogItem', []);
    seedTable('ChatMessage', []);
    const res = await request(buildApp())
      .post(`/api/businesses/${BIZ}/catalog/item-1/request`)
      .set('x-test-user-id', CUSTOMER)
      .send({});
    expect(res.status).toBe(404);
    expect(getTable('ChatMessage') || []).toHaveLength(0);
  });
});

// ── GET /:businessId/bookings ────────────────────────────────

describe('Bookings list', () => {
  function seedBookings() {
    const booking = { owner_type: 'business', owner_id: BIZ, invitee_user_id: CUSTOMER, cohost_of_booking_id: null };
    seedTable('Booking', [
      { ...booking, id: 'b1', status: 'pending', created_at: '2026-06-01T00:00:00Z' },
      { ...booking, id: 'b2', status: 'confirmed', created_at: '2026-06-10T00:00:00Z' },
      { ...booking, id: 'b2-second-host', status: 'confirmed', cohost_of_booking_id: 'b2', created_at: '2026-06-10T00:00:00Z' },
      { ...booking, id: 'b3', owner_id: OTHER_BIZ, status: 'pending', created_at: '2026-06-09T00:00:00Z' },
    ]);
  }

  test('403 (before any query) when the caller lacks access', async () => {
    seedBookings();
    checkBusinessPermission.mockResolvedValue({ hasAccess: false });
    const res = await request(buildApp())
      .get(`/api/businesses/${BIZ}/bookings`)
      .set('x-test-user-id', 'stranger');
    expect(res.status).toBe(403);
    expect(res.body.bookings).toBeUndefined();
  });

  test('returns only this business\'s bookings', async () => {
    seedBookings();
    const res = await request(buildApp())
      .get(`/api/businesses/${BIZ}/bookings`)
      .set('x-test-user-id', CUSTOMER);
    expect(res.status).toBe(200);
    expect(res.body.bookings.map((b) => b.id).sort()).toEqual(['b1', 'b2']); // OTHER_BIZ and a second host's row excluded
    expect(res.body.bookings.find((b) => b.id === 'b2')).toMatchObject({ status: 'accepted', requester_id: CUSTOMER });
  });

  test('applies a valid status filter', async () => {
    seedBookings();
    const res = await request(buildApp())
      .get(`/api/businesses/${BIZ}/bookings?status=pending`)
      .set('x-test-user-id', CUSTOMER);
    expect(res.body.bookings.map((b) => b.id)).toEqual(['b1']);
  });

  test('ignores an invalid status (allowlist) and returns all scoped rows', async () => {
    seedBookings();
    const res = await request(buildApp())
      .get(`/api/businesses/${BIZ}/bookings?status=garbage`)
      .set('x-test-user-id', CUSTOMER);
    expect(res.body.bookings.map((b) => b.id).sort()).toEqual(['b1', 'b2']);
  });
});

// ── GET /my-businesses (enrichment) ──────────────────────────

describe('My businesses enrichment', () => {
  test('projects rating, verification tier, team chips, and stats', async () => {
    getAllSeatsForUser.mockResolvedValue([
      { seat_id: 'seat-1', role_base: 'owner', display_name: 'Founder', business_user_id: BIZ, business_username: 'big', business_name: 'Big Tree' },
    ]);
    seedTable('User', [
      { id: BIZ, username: 'big', name: 'Big Tree Handyman', profile_picture_url: null, account_type: 'business', city: 'Elm Park', state: 'NY', average_rating: 4.9, review_count: 218 },
    ]);
    seedTable('BusinessProfile', [
      { business_user_id: BIZ, business_type: 'home_services', categories: ['handyman'], is_published: true, logo_file_id: null, banner_file_id: null, description: 'Local crew', identity_verification_tier: 'bi3_documented' },
    ]);
    seedTable('BusinessSeat', [
      { business_user_id: BIZ, display_name: 'Mary Jones', display_avatar_file_id: 'file-1', is_active: true, created_at: '2026-01-01T00:00:00Z' },
      { business_user_id: BIZ, display_name: 'Alex Kim', display_avatar_file_id: null, is_active: true, created_at: '2026-01-02T00:00:00Z' },
      { business_user_id: BIZ, display_name: 'Pat', display_avatar_file_id: null, is_active: true, created_at: '2026-01-03T00:00:00Z' },
      { business_user_id: BIZ, display_name: 'Dev Rao', display_avatar_file_id: null, is_active: true, created_at: '2026-01-04T00:00:00Z' },
      { business_user_id: BIZ, display_name: 'Inactive', display_avatar_file_id: null, is_active: false, created_at: '2026-01-05T00:00:00Z' },
    ]);
    seedTable('ChatParticipant', [
      { user_id: BIZ, is_active: true, unread_count: 3 },
      { user_id: BIZ, is_active: true, unread_count: 1 },
      { user_id: BIZ, is_active: true, unread_count: 0 }, // read — excluded
      { user_id: BIZ, is_active: false, unread_count: 5 }, // inactive — excluded
    ]);
    const booking = { owner_type: 'business', owner_id: BIZ, status: 'confirmed', cohost_of_booking_id: null };
    seedTable('Booking', [
      { ...booking, id: 'k1', created_at: recentISO() },
      { ...booking, id: 'k2', created_at: recentISO() },
      { ...booking, id: 'k3', created_at: oldISO() }, // outside 7d — excluded
      { ...booking, id: 'k4', created_at: recentISO(), status: 'cancelled' }, // called off — excluded
    ]);

    const res = await request(buildApp())
      .get('/api/businesses/my-businesses')
      .set('x-test-user-id', 'me');

    expect(res.status).toBe(200);
    const row = res.body.businesses.find((b) => b.business_user_id === BIZ);
    expect(row.business.average_rating).toBe(4.9);
    expect(row.business.review_count).toBe(218);
    expect(row.profile.identity_verification_tier).toBe('bi3_documented');
    expect(row.stats).toEqual({ open_chats: 2, bookings_this_week: 2 });
    expect(row.team.count).toBe(4); // inactive seat excluded
    expect(row.team.members).toHaveLength(3); // capped at 3
    expect(row.team.members[0]).toEqual({ name: 'Mary Jones', initials: 'MJ', avatar_file_id: 'file-1' });
    expect(row.team.members[2]).toEqual({ name: 'Pat', initials: 'PA', avatar_file_id: null }); // single word → first 2 letters
  });

  test('defaults team/stats to zero when there are no seats, chats, or bookings', async () => {
    getAllSeatsForUser.mockResolvedValue([
      { seat_id: 'seat-1', role_base: 'owner', display_name: null, business_user_id: BIZ, business_username: 'solo', business_name: 'Solo Shop' },
    ]);
    seedTable('User', [{ id: BIZ, username: 'solo', name: 'Solo Shop', account_type: 'business', city: 'Reno', state: 'NV' }]);
    seedTable('BusinessProfile', []);
    seedTable('BusinessSeat', []);
    seedTable('ChatParticipant', []);
    seedTable('Booking', []);

    const res = await request(buildApp())
      .get('/api/businesses/my-businesses')
      .set('x-test-user-id', 'me');

    expect(res.status).toBe(200);
    const row = res.body.businesses.find((b) => b.business_user_id === BIZ);
    expect(row.team).toEqual({ count: 0, members: [] });
    expect(row.stats).toEqual({ open_chats: 0, bookings_this_week: 0 });
    expect(row.profile).toBeNull();
  });
});
