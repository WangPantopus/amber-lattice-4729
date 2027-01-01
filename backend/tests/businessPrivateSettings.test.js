/**
 * The number a business's missed-order texts go to is only for those who may change its ordering settings
 * (catalog.manage), as businessCommerce/settings.js teamView has it. GET /:businessId and GET /:businessId/dashboard
 * also answer with the profile row, which holds those settings as they are stored. Nobody gets the columns of that row
 * that only the server uses.
 *
 * Drives the real handlers and the real permission helpers over the in-memory tables.
 */

const express = require('express');
const request = require('supertest');
const supabaseAdmin = require('./__mocks__/supabaseAdmin');

const { resetTables, seedTable } = supabaseAdmin;

const BIZ = 'biz-1';
const NUMBER = '+13605550123';
// What only the server uses: the owner's personal account, the mail address row, the fee, who verified the business,
// and what its jobs keep count of.
const INTERNAL = {
  personal_user_id: 'owner',
  mailing_address_id: 'address-1',
  fee_override_pct: 10,
  verified_by: 'reviewer',
  reminder_count: 2,
  avg_response_calc_at: '2026-12-01T00:00:00.000Z',
  founding_benefit_expires_at: '2027-06-01T00:00:00.000Z',
};
// The server's keys in the attributes name who answered a business-file line and keep what the owner hid.
const ATTRIBUTES = {
  price_level: '$$',
  catalog_ids: { pantopus_id: 'place-1' },
  claim: { method: 'phone', kyb: { stripe_legal_name: 'Made-up Holdings' } },
  file_overrides: {
    public_phone: {
      state: 'hidden', value_before: '+13605550199', at: '2026-12-01T00:00:00.000Z', by: 'owner-account',
    },
    record: { response: { text: 'Renewed.', at: '2026-12-01T00:00:00.000Z', by: 'owner-account' } },
  },
};

const app = express();
app.use('/api/businesses', require('../routes/businesses'));

const page = (userId) => request(app).get(`/api/businesses/${BIZ}`).set('x-test-user-id', userId);
const dashboard = (userId) => request(app).get(`/api/businesses/${BIZ}/dashboard`).set('x-test-user-id', userId);

beforeEach(() => {
  resetTables();
  seedTable('User', [{
    id: BIZ, username: 'bakery', name: 'Corner Bakery', email: 'bakery@example.com', account_type: 'business',
  }]);
  seedTable('BusinessProfile', [{
    business_user_id: BIZ,
    business_type: 'restaurant',
    is_published: true,
    founding_badge: true,
    ...INTERNAL,
    attributes: ATTRIBUTES,
    commerce_settings: { ordering_enabled: true, sms_alert_enabled: true, sms_alert_phone_e164: NUMBER },
  }]);
  seedTable('BusinessTeam', ['owner', 'admin', 'staff'].map((role) => (
    { business_user_id: BIZ, user_id: role, role_base: role, is_active: true })));
  seedTable('BusinessRolePermission', [
    { role_base: 'admin', permission: 'catalog.manage', allowed: true },
    { role_base: 'staff', permission: 'orders.manage', allowed: true },
  ]);
});
afterEach(() => jest.restoreAllMocks());

describe.each([['GET /:businessId', page], ['GET /:businessId/dashboard', dashboard]])('%s', (_route, open) => {
  test.each(['owner', 'admin'])('gives the number to the %s, who may change it', async (member) => {
    const res = await open(member);
    expect(res.status).toBe(200);
    expect(res.body.profile.commerce_settings).toMatchObject({ ordering_enabled: true, sms_alert_phone_e164: NUMBER });
  });

  test('leaves the number out for counter staff and keeps the rest of the settings', async () => {
    const res = await open('staff');
    expect(res.status).toBe(200);
    expect(res.body.profile.commerce_settings).toEqual({ ordering_enabled: true, sms_alert_enabled: true });
    expect(JSON.stringify(res.body)).not.toContain(NUMBER);
  });

  test.each(['owner', 'admin', 'staff'])('keeps the columns only the server uses from the %s', async (member) => {
    const { body: { profile } } = await open(member);
    expect(profile).toMatchObject({ business_type: 'restaurant', is_published: true, founding_badge: true });
    expect(Object.keys(INTERNAL).filter((column) => column in profile)).toEqual([]);
    // The apps read which business-file lines are hidden, and nothing else of the server's keys.
    expect(profile.attributes).toEqual({
      price_level: '$$', file_overrides: { public_phone: { state: 'hidden' }, record: {} },
    });
  });
});

test('someone outside the team gets none of the settings, nor the columns only the server uses', async () => {
  const res = await page('neighbor');
  expect(res.status).toBe(200);
  expect(res.body.profile.business_type).toBe('restaurant');
  expect(res.body.profile).not.toHaveProperty('commerce_settings');
  expect(Object.keys(INTERNAL).filter((column) => column in res.body.profile)).toEqual([]);
  expect(res.body.profile.attributes).toEqual({ price_level: '$$' });
  expect(JSON.stringify(res.body)).not.toContain(NUMBER);

  expect((await dashboard('neighbor')).status).toBe(403);
});

test('a permission check that fails leaves the number out, and the page still loads', async () => {
  const from = supabaseAdmin.from.bind(supabaseAdmin);
  const failed = {
    select: () => failed, eq: () => failed, maybeSingle: async () => ({ data: null, error: { code: '08006' } }),
  };
  jest.spyOn(supabaseAdmin, 'from').mockImplementation((table) => (
    table === 'BusinessPermissionOverride' ? failed : from(table)));

  const res = await page('admin');
  expect(res.status).toBe(200);
  expect(res.body.profile.commerce_settings).toEqual({ ordering_enabled: true, sms_alert_enabled: true });
});
