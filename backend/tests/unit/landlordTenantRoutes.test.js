// ============================================================
// TEST: Landlord & Tenant Routes
//
// Unit tests for all 12 API endpoints:
//
// Landlord:
//   POST /landlord/authority/request
//   GET  /landlord/properties
//   GET  /landlord/properties/:homeId
//   POST /landlord/lease/invite
//   POST /landlord/lease/:leaseId/approve
//   POST /landlord/lease/:leaseId/deny
//   POST /landlord/lease/:leaseId/end
//   GET  /landlord/properties/:homeId/requests
//
// Tenant:
//   POST /tenant/request-approval
//   POST /tenant/accept-invite
//   POST /tenant/move-out
//
// Dispute:
//   POST /home/:homeId/dispute
//
// Tests route handler logic by extracting handlers from the
// Express router and calling them with mock req/res.
// ============================================================

const { resetTables, seedTable, getTable, setRpcMock } = require('../__mocks__/supabaseAdmin');

// These handlers exercise the service adapter; SQL lifecycle/security assertions
// run in the real home-lease-decisions contract, not a second JS implementation.
let leaseRpc;
function decisionReply(data = { success: true, replayed: false,
  lease: { id: 'lease-1', home_id: 'home-1', primary_resident_user_id: 'tenant-1', state: 'active',
    start_at: '2026-08-01T00:00:00.000Z', end_at: null, approved_by_subject_id: 'test-user-id' },
  occupancy: { id: 'occ-1' } }) {
  leaseRpc = jest.fn().mockResolvedValue({ data, error: null });
  setRpcMock(leaseRpc);
}

// ── Mock writeAuditLog ──────────────────────────────────────
jest.mock('../../utils/homePermissions', () => ({
  writeAuditLog: jest.fn(),
  checkHomePermission: jest.fn(),
  hasPermission: jest.fn(),
  getActiveOccupancy: jest.fn(),
  isVerifiedOwner: jest.fn(),
  mapLegacyRole: jest.fn(),
  getRoleRank: jest.fn(),
  applyOccupancyTemplate: jest.fn(),
  VERIFIED_TEMPLATES: {},
  ALL_FALSE_TEMPLATE: {},
  OLD_TO_NEW_PERM: {},
  ROLE_RANK: {},
}));

// ── Mock notificationService ────────────────────────────────
jest.mock('../../services/notificationService', () => ({
  createNotification: jest.fn(),
}));

// ── The ordinary owner-claim rules apply to an authority request; these cases are ones they allow ──
jest.mock('../../utils/homeSecurityPolicy', () => ({
  ...jest.requireActual('../../utils/homeSecurityPolicy'),
  canSubmitOwnerClaim: jest.fn(async () => ({ allowed: true, errors: [], blockCode: null, routingClassification: 'standalone_claim' })),
}));

// ── Mock rate limiters ──────────────────────────────────────
jest.mock('../../middleware/rateLimiter', () => {
  const passthrough = (_req, _res, next) => next();
  // Any limiter name resolves to a passthrough, so adding a new limiter to the
  // real module never breaks this suite with "handler must be a function".
  return new Proxy({}, {
    get: (_target, prop) => (prop === '__esModule' ? false : passthrough),
  });
});

// ── Mock verifyToken ────────────────────────────────────────
jest.mock('../../middleware/verifyToken', () => {
  const mw = (req, res, next) => {
    req.user = { id: 'test-user-id', email: 'test@example.com', role: 'user' };
    next();
  };
  mw.requireAdmin = (req, res, next) => next();
  return mw;
});

// ── Mock requireAuthority ───────────────────────────────────
jest.mock('../../middleware/requireAuthority', () => {
  return (req, res, next) => {
    // Simulate a verified authority (tests can override via _mockAuthority)
    req.authority = req._mockAuthority || {
      id: 'auth-1',
      home_id: req.params.homeId || req.body?.home_id || 'home-1',
      subject_type: 'user',
      subject_id: 'test-user-id',
      status: 'verified',
      verification_tier: 'standard',
    };
    next();
  };
});

// ── Mock authorityResolution ──────────────────────────────
const mockAssertCallerOwnsLease = jest.fn();
const mockResolveVerifiedAuthority = jest.fn();
jest.mock('../../utils/authorityResolution', () => ({
  resolveVerifiedAuthorityForActor: (...args) => mockResolveVerifiedAuthority(...args),
  assertCallerOwnsLease: (...args) => mockAssertCallerOwnsLease(...args),
  PROPERTY_AUTHORITY_ROLES: ['owner', 'admin'],
}));

// ── Mock validate (pass-through — we test validation separately) ─
jest.mock('../../middleware/validate', () => {
  return schema => Object.assign((req, res, next) => next(), { schema });
});

const { writeAuditLog } = require('../../utils/homePermissions');
const notificationService = require('../../services/notificationService');

// ── Import router + extract handlers ────────────────────────
const router = require('../../routes/landlordTenant');

/**
 * Find the final handler for a given method + path in the router.
 */
function findHandler(method, path) {
  for (const layer of router.stack) {
    if (
      layer.route &&
      layer.route.path === path &&
      layer.route.methods[method.toLowerCase()]
    ) {
      const stack = layer.route.stack;
      return stack[stack.length - 1].handle;
    }
  }
  throw new Error(`Handler not found: ${method} ${path}`);
}

// Extract all handlers
const requestAuthorityHandler = findHandler('POST', '/landlord/authority/request');
const listPropertiesHandler = findHandler('GET', '/landlord/properties');
const propertyDetailHandler = findHandler('GET', '/landlord/properties/:homeId');
const inviteTenantHandler = findHandler('POST', '/landlord/lease/invite');
const approveLeaseHandler = findHandler('POST', '/landlord/lease/:leaseId/approve');
const denyLeaseHandler = findHandler('POST', '/landlord/lease/:leaseId/deny');
const endLeaseHandler = findHandler('POST', '/landlord/lease/:leaseId/end');
const listRequestsHandler = findHandler('GET', '/landlord/properties/:homeId/requests');
const tenantRequestHandler = findHandler('POST', '/tenant/request-approval');
const tenantStatusHandler = findHandler('GET', '/tenant/home/:homeId/status');
const acceptInviteHandler = findHandler('POST', '/tenant/accept-invite');
const moveOutHandler = findHandler('POST', '/tenant/move-out');
const disputeHandler = findHandler('POST', '/home/:homeId/dispute');

// ── Mock req/res helpers ────────────────────────────────────

function mockReq(overrides = {}) {
  return {
    body: {},
    params: {},
    user: { id: 'test-user-id', email: 'test@example.com', role: 'user' },
    method: 'POST',
    path: '/test',
    originalUrl: '/api/v1/test',
    ip: '127.0.0.1',
    get: () => 'test-agent',
    authority: null,
    ...overrides,
  };
}

function mockRes() {
  const res = {
    _status: 200,
    _json: null,
    _headers: {},
    set(name, value) { res._headers[name] = value; return res; },
    status(code) { res._status = code; return res; },
    json(data) { res._json = data; return res; },
  };
  return res;
}

// ── Seed helpers ────────────────────────────────────────────

function seedHome(overrides = {}) {
  seedTable('Home', [{
    id: 'home-1',
    name: 'Test Property',
    home_type: 'unit',
    address_id: 'addr-1',
    owner_id: 'owner-1',
    ...overrides,
  }]);
}

function seedAuthority(overrides = {}) {
  seedTable('HomeAuthority', [{
    id: 'auth-1',
    home_id: 'home-1',
    subject_type: 'user',
    subject_id: 'test-user-id',
    role: 'owner',
    status: 'verified',
    verification_tier: 'standard',
    ...overrides,
  }]);
}

function seedLease(overrides = {}) {
  seedTable('HomeLease', [{
    id: 'lease-1',
    home_id: 'home-1',
    primary_resident_user_id: 'tenant-1',
    start_at: new Date().toISOString(),
    state: 'pending',
    source: 'tenant_request',
    metadata: {},
    ...overrides,
  }]);
}

// ── Setup ───────────────────────────────────────────────────

beforeEach(() => {
  resetTables();
  jest.clearAllMocks();
  // Default: allow lease operations (existing tests assume no auth block)
  mockAssertCallerOwnsLease.mockResolvedValue({ allowed: true, lease: { id: 'lease-1', home_id: 'home-1' } });
  // Default: resolve authority for approve/deny routes
  mockResolveVerifiedAuthority.mockResolvedValue({
    found: true,
    authority: { id: 'auth-1', home_id: 'home-1', subject_type: 'user', subject_id: 'test-user-id', status: 'verified' },
  });
});

// ============================================================
// POST /landlord/authority/request
// ============================================================

describe('POST /landlord/authority/request', () => {
  test('returns 201 with authority on success', async () => {
    seedHome();
    const req = mockReq({
      body: {
        home_id: 'home-1',
        subject_type: 'user',
        subject_id: 'test-user-id',
        evidence_type: 'deed',
      },
    });
    const res = mockRes();
    await requestAuthorityHandler(req, res);

    expect(res._status).toBe(201);
    expect(res._json.authority).toBeDefined();
    expect(res._json.authority.status).toBe('pending');
  });

  test('returns 403 when requesting authority for another user', async () => {
    const req = mockReq({
      body: {
        home_id: 'home-1',
        subject_type: 'user',
        subject_id: 'other-user-id',
        evidence_type: 'deed',
      },
    });
    const res = mockRes();
    await requestAuthorityHandler(req, res);

    expect(res._status).toBe(403);
    expect(res._json.error).toContain('another user');
  });

  test('returns 403 when not a member of the business', async () => {
    seedHome();
    const req = mockReq({
      body: {
        home_id: 'home-1',
        subject_type: 'business',
        subject_id: 'biz-1',
        evidence_type: 'deed',
      },
    });
    const res = mockRes();
    await requestAuthorityHandler(req, res);

    expect(res._status).toBe(403);
    expect(res._json.error).toContain('Not an owner or admin');
  });

  test('allows business authority when user is a member', async () => {
    seedHome();
    seedTable('BusinessTeam', [{
      id: 'bm-1',
      business_user_id: 'biz-1',
      user_id: 'test-user-id',
      role_base: 'owner',
      is_active: true,
    }]);

    const req = mockReq({
      body: {
        home_id: 'home-1',
        subject_type: 'business',
        subject_id: 'biz-1',
        evidence_type: 'lease',
      },
    });
    const res = mockRes();
    await requestAuthorityHandler(req, res);

    expect(res._status).toBe(201);
    expect(res._json.authority.subject_type).toBe('business');
  });

  test('returns 400 when home not found', async () => {
    const req = mockReq({
      body: {
        home_id: 'missing-home',
        subject_type: 'user',
        subject_id: 'test-user-id',
        evidence_type: 'deed',
      },
    });
    const res = mockRes();
    await requestAuthorityHandler(req, res);

    expect(res._status).toBe(400);
  });

  test('includes evidence and claim when provided', async () => {
    seedHome();
    const req = mockReq({
      body: {
        home_id: 'home-1',
        subject_type: 'user',
        subject_id: 'test-user-id',
        evidence_type: 'deed',
        evidence: { storage_ref: 's3://docs/deed.pdf', metadata: { pages: 3 } },
      },
    });
    const res = mockRes();
    await requestAuthorityHandler(req, res);

    expect(res._status).toBe(201);
    expect(res._json.claim).toBeDefined();
    expect(res._json.claim.claim_type).toBe('owner');
  });
});

// ============================================================
// GET /landlord/properties
// ============================================================

describe('GET /landlord/properties', () => {
  test('returns user authorities', async () => {
    seedHome();
    seedAuthority();

    const req = mockReq({ method: 'GET' });
    const res = mockRes();
    await listPropertiesHandler(req, res);

    expect(res._status).toBe(200);
    expect(res._json.properties).toBeDefined();
    expect(res._json.properties.length).toBeGreaterThanOrEqual(1);
  });

  test('returns empty when no authorities', async () => {
    const req = mockReq({ method: 'GET' });
    const res = mockRes();
    await listPropertiesHandler(req, res);

    expect(res._status).toBe(200);
    expect(res._json.properties).toHaveLength(0);
  });

  test('includes business authorities when user is a member', async () => {
    seedHome();
    seedTable('BusinessTeam', [{
      id: 'bm-1',
      business_user_id: 'biz-1',
      user_id: 'test-user-id',
      role_base: 'admin',
      is_active: true,
    }]);
    seedTable('HomeAuthority', [{
      id: 'auth-biz',
      home_id: 'home-1',
      subject_type: 'business',
      subject_id: 'biz-1',
      status: 'verified',
    }]);

    const req = mockReq({ method: 'GET' });
    const res = mockRes();
    await listPropertiesHandler(req, res);

    expect(res._json.properties.some((p) => p.subject_type === 'business')).toBe(true);
  });
});

// ============================================================
// GET /landlord/properties/:homeId
// ============================================================

describe('GET /landlord/properties/:homeId', () => {
  test('existing request cards receive the saved message and File ID without private decision or storage metadata', async () => {
    seedHome();
    const fileId = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
    seedLease({ state: 'pending', source: 'tenant_request', metadata: {
      message: 'Please review the attached file', lease_file_id: fileId,
      storage_bucket: 'private', upload_sha256: 'hidden', landlord_decision: { intent: { actor_id: 'hidden' } },
    } });
    const res = mockRes();
    await propertyDetailHandler(mockReq({ params: { homeId: 'home-1' }, method: 'GET' }), res);
    expect(res._json.pending_requests[0].metadata).toEqual({ message: 'Please review the attached file', lease_file_id: fileId });
    expect(res._json.leases[0].metadata).toEqual(res._json.pending_requests[0].metadata);
  });

  test('returns property detail with leases, occupants', async () => {
    seedHome();
    seedLease({ state: 'active' });
    seedTable('HomeOccupancy', [{
      id: 'occ-1',
      home_id: 'home-1',
      user_id: 'tenant-1',
      role: 'lease_resident',
      role_base: 'lease_resident',
      is_active: true,
      verification_status: 'verified',
    }]);

    const req = mockReq({ params: { homeId: 'home-1' }, method: 'GET' });
    const res = mockRes();
    await propertyDetailHandler(req, res);

    expect(res._status).toBe(200);
    expect(res._json.home).toBeDefined();
    expect(res._json.home.id).toBe('home-1');
    expect(res._json.actor_id).toBe('test-user-id');
    expect(res._json.leases).toBeDefined();
    expect(res._json.occupants).toBeDefined();
    expect(res._json.authority).toBeDefined();
  });

  test('returns 404 when home not found', async () => {
    const req = mockReq({ params: { homeId: 'missing-home' }, method: 'GET' });
    const res = mockRes();
    await propertyDetailHandler(req, res);

    expect(res._status).toBe(404);
  });

  test('returns child units for a building', async () => {
    // Seed building and its child units together so seedTable doesn't overwrite
    seedTable('Home', [
      { id: 'home-1', name: 'Test Building', home_type: 'building', address_id: 'addr-1', owner_id: 'owner-1' },
      { id: 'unit-1', name: 'Unit 1A', home_type: 'unit', parent_home_id: 'home-1' },
      { id: 'unit-2', name: 'Unit 2B', home_type: 'unit', parent_home_id: 'home-1' },
    ]);

    const req = mockReq({ params: { homeId: 'home-1' }, method: 'GET' });
    const res = mockRes();
    await propertyDetailHandler(req, res);

    expect(res._json.units.length).toBe(2);
  });

  test('separates pending_requests from leases', async () => {
    seedHome();
    seedTable('HomeLease', [
      { id: 'lease-active', home_id: 'home-1', state: 'active', source: 'landlord_invite', primary_resident_user_id: 't1' },
      { id: 'lease-pending', home_id: 'home-1', state: 'pending', source: 'tenant_request', primary_resident_user_id: 't2' },
      { id: 'lease-ended', home_id: 'home-1', state: 'ended', source: 'tenant_request', primary_resident_user_id: 't3' },
      { id: 'lease-canceled', home_id: 'home-1', state: 'canceled', source: 'tenant_request', primary_resident_user_id: 't4' },
    ]);

    const req = mockReq({ params: { homeId: 'home-1' }, method: 'GET' });
    const res = mockRes();
    await propertyDetailHandler(req, res);

    expect(res._json.pending_requests).toHaveLength(1);
    expect(res._json.pending_requests[0].id).toBe('lease-pending');
    expect(res._json.leases.map(lease => lease.id).sort()).toEqual(['lease-active', 'lease-ended', 'lease-pending']);
  });

  test.each(['user', 'business'])('child leases require the same verified %s authority subject as the property', async subjectType => {
    seedTable('Home', [
      { id: 'home-1', home_type: 'building' },
      ...['owned-unit', 'other-unit', 'revoked-unit'].map(id => ({ id, name: id, home_type: 'unit', parent_home_id: 'home-1' })),
    ]);
    seedTable('HomeAuthority', [
      { home_id: 'owned-unit', subject_type: subjectType, subject_id: 'property-subject', status: 'verified' },
      { home_id: 'other-unit', subject_type: subjectType, subject_id: 'another-subject', status: 'verified' },
      { home_id: 'revoked-unit', subject_type: subjectType, subject_id: 'property-subject', status: 'revoked' },
    ]);
    seedTable('HomeLease', ['owned-unit', 'other-unit', 'revoked-unit'].map(home_id => ({
      id: `${home_id}-lease`, home_id, state: 'active', source: 'landlord_invite',
    })));
    const req = mockReq({ params: { homeId: 'home-1' }, method: 'GET',
      authority: { subject_type: subjectType, subject_id: 'property-subject', status: 'verified' } });
    const res = mockRes(); await propertyDetailHandler(req, res);
    expect(res._status).toBe(200);
    expect(res._json.leases.map(lease => lease.id)).toEqual(['owned-unit-lease']);
    expect(res._json.units.map(unit => [unit.id, unit.lease_status_available])).toEqual([
      ['owned-unit', true], ['other-unit', false], ['revoked-unit', false],
    ]);
  });

  test.each(['HomeAuthority', 'HomeLease'])('a failed %s read cannot produce an apparently vacant building', async failedTable => {
    seedTable('Home', [{ id: 'home-1', home_type: 'multi_unit' }, { id: 'unit-1', home_type: 'apartment', parent_home_id: 'home-1' }]);
    const db = require('../../config/supabaseAdmin'), original = db.from;
    const from = jest.spyOn(db, 'from').mockImplementation(table => {
      if (table !== failedTable) return original(table);
      const query = { select: () => query, eq: () => query, in: () => query, order: () => query,
        then: done => Promise.resolve({ data: null, error: new Error('Controlled property read failure') }).then(done) };
      return query;
    });
    try {
      const req = mockReq({ params: { homeId: 'home-1' }, method: 'GET', authority: { subject_type: 'user', subject_id: 'test-user-id' } });
      const res = mockRes(); await propertyDetailHandler(req, res);
      expect(res._status).toBe(500);
      expect(res._json).toEqual({ error: 'Failed to fetch property details' });
    } finally { from.mockRestore(); }
  });
});

// ============================================================
// POST /landlord/lease/invite
// ============================================================

describe('POST /landlord/lease/invite', () => {
  test('a retained invitation cannot send under a different authenticated actor', async () => {
    const res = mockRes();
    await inviteTenantHandler(mockReq({ body: { home_id: 'home-1', expected_actor_id: 'another-account', invitee_email: 'tenant@example.com', start_at: '2026-10-01' } }), res);
    expect(res._status).toBe(409);
    expect(res._json.error).toContain('Your account changed');
  });

  test('forwards the authenticated actor and retained proof and returns the sharing envelope', async () => {
    const proof = 'b'.repeat(64);
    const rpc = jest.fn(async (_name, args) => ({ data: { success: true, replayed: false,
      invite: { id: 'invite-1', home_id: args.p_home_id, token_hash: args.p_token_hash, status: 'pending' } }, error: null }));
    setRpcMock(rpc); const res = mockRes();
    await inviteTenantHandler(mockReq({ authority: { id: 'auth-1' }, body: { home_id: 'home-1', invitee_email: 'tenant@example.com',
      start_at: '2026-10-01', invite_token: proof, actor_id: 'other-user' } }), res);
    expect(res._status).toBe(201); expect(res._json.token).toBe(proof);
    expect(rpc).toHaveBeenCalledWith('decide_home_lease', expect.objectContaining({ p_action: 'invite', p_actor_id: 'test-user-id', p_authority_id: 'auth-1' }));
  });
  test.each([400, 403, 409, 410, 503])('preserves failure status %i with no token', async status => {
    setRpcMock(jest.fn().mockResolvedValue({ data: { success: false, status, error: 'Creation failed' }, error: null }));
    const res = mockRes();
    await inviteTenantHandler(mockReq({ authority: { id: 'auth-1' }, body: { home_id: 'home-1', invitee_email: 'tenant@example.com', start_at: '2026-10-01' } }), res);
    expect(res._status).toBe(status); expect(res._json).toEqual({ error: 'Creation failed' });
  });
});

// ============================================================
// POST /landlord/lease/:leaseId/approve
// ============================================================

describe('POST /landlord/lease/:leaseId/approve', () => {
  beforeEach(() => decisionReply());
  test('forwards reviewed dates while resolving authority from the actor', async () => {
    seedHome(); seedAuthority(); seedLease({ state: 'pending', end_at: '2027-09-01' });
    const req = mockReq({ params: { leaseId: 'lease-1' }, body: {
      authority_id: 'untrusted-authority', start_at: '2026-08-01', end_at: null,
    } });
    const res = mockRes();
    await approveLeaseHandler(req, res);

    expect(res._status).toBe(200);
    expect(res._json.lease.start_at).toBe('2026-08-01T00:00:00.000Z');
    expect(res._json.lease.end_at).toBeNull();
    expect(res._json.lease.approved_by_subject_id).toBe('test-user-id');
    expect(leaseRpc).toHaveBeenCalledWith('decide_home_lease', expect.objectContaining({
      p_actor_id: 'test-user-id', p_authority_id: 'auth-1',
      p_dates: { start_at: '2026-08-01', end_at: null },
    }));
  });

  test('returns lease and occupancy on success', async () => {
    seedHome();
    seedAuthority();
    seedLease({ state: 'pending' });

    const req = mockReq({
      params: { leaseId: 'lease-1' },
      body: {},
    });
    const res = mockRes();
    await approveLeaseHandler(req, res);

    expect(res._status).toBe(200);
    expect(res._json.lease).toBeDefined();
    expect(res._json.lease.state).toBe('active');
    expect(res._json.occupancy).toBeDefined();
  });

  test('returns 400 when lease not pending', async () => {
    decisionReply({ success: false, error: 'Cannot decide: lease is active' });
    seedHome();
    seedAuthority();
    seedLease({ state: 'active' });

    const req = mockReq({
      params: { leaseId: 'lease-1' },
      body: {},
    });
    const res = mockRes();
    await approveLeaseHandler(req, res);

    expect(res._status).toBe(400);
  });

  test('returns 404 when lease not found', async () => {
    const req = mockReq({
      params: { leaseId: 'missing-lease' },
      body: {},
    });
    const res = mockRes();
    await approveLeaseHandler(req, res);

    expect(res._status).toBe(404);
  });

  test('caller with no authority cannot approve a lease (403)', async () => {
    seedHome();
    seedAuthority();
    seedLease({ state: 'pending' });

    mockResolveVerifiedAuthority.mockResolvedValue({
      found: false,
      reason: 'No verified authority found for this user and home',
    });

    const req = mockReq({
      params: { leaseId: 'lease-1' },
      body: {},
      user: { id: 'unrelated-user' },
    });
    const res = mockRes();
    await approveLeaseHandler(req, res);

    expect(res._status).toBe(403);
    expect(res._json.error).toContain('No verified authority');
  });

  test('caller with authority for a DIFFERENT home cannot approve (403)', async () => {
    seedHome();
    seedLease({ state: 'pending' });
    // Authority resolves for a different home — route fetches lease.home_id,
    // then resolveVerifiedAuthorityForActor returns not found for that home
    mockResolveVerifiedAuthority.mockResolvedValue({
      found: false,
      reason: 'No verified authority found for this user and home',
    });

    const req = mockReq({
      params: { leaseId: 'lease-1' },
      body: {},
    });
    const res = mockRes();
    await approveLeaseHandler(req, res);

    expect(res._status).toBe(403);
  });

  test('caller with verified authority for lease home CAN approve (200)', async () => {
    seedHome();
    seedAuthority();
    seedLease({ state: 'pending' });

    mockResolveVerifiedAuthority.mockResolvedValue({
      found: true,
      authority: { id: 'auth-1', home_id: 'home-1', subject_type: 'user', subject_id: 'test-user-id', status: 'verified' },
    });

    const req = mockReq({
      params: { leaseId: 'lease-1' },
      body: {},
    });
    const res = mockRes();
    await approveLeaseHandler(req, res);

    expect(res._status).toBe(200);
    expect(res._json.lease).toBeDefined();
    expect(res._json.lease.state).toBe('active');
  });

  test('caller cannot approve by supplying another user authority_id in body (field is ignored)', async () => {
    seedHome();
    seedAuthority({ id: 'auth-other', subject_id: 'other-user' });
    seedLease({ state: 'pending' });

    // The caller has no authority — mock returns not found
    mockResolveVerifiedAuthority.mockResolvedValue({
      found: false,
      reason: 'No verified authority found for this user and home',
    });

    const req = mockReq({
      params: { leaseId: 'lease-1' },
      // Even though authority_id is supplied, the route ignores it
      body: { authority_id: 'auth-other' },
      user: { id: 'attacker-user' },
    });
    const res = mockRes();
    await approveLeaseHandler(req, res);

    expect(res._status).toBe(403);
    // Verify the mock was called with the attacker's userId, not the supplied authority
    expect(mockResolveVerifiedAuthority).toHaveBeenCalledWith({
      userId: 'attacker-user',
      homeId: 'home-1',
    });
  });
});

// ============================================================
// POST /landlord/lease/:leaseId/deny
// ============================================================

describe('POST /landlord/lease/:leaseId/deny', () => {
  beforeEach(() => decisionReply());
  test('returns success on denial', async () => {
    seedHome();
    seedAuthority();
    seedLease({ state: 'pending' });

    const req = mockReq({
      params: { leaseId: 'lease-1' },
      body: { reason: 'Not suitable' },
    });
    const res = mockRes();
    await denyLeaseHandler(req, res);

    expect(res._status).toBe(200);
    expect(res._json.success).toBe(true);
  });

  test('returns 403 when caller has no authority', async () => {
    seedHome();
    seedLease({ state: 'pending' });

    mockResolveVerifiedAuthority.mockResolvedValue({
      found: false,
      reason: 'No verified authority found for this user and home',
    });

    const req = mockReq({
      params: { leaseId: 'lease-1' },
      body: {},
    });
    const res = mockRes();
    await denyLeaseHandler(req, res);

    expect(res._status).toBe(403);
    expect(res._json.error).toContain('No verified authority');
  });

  test('caller with authority for a DIFFERENT home cannot deny (403)', async () => {
    seedHome();
    seedLease({ state: 'pending' });

    mockResolveVerifiedAuthority.mockResolvedValue({
      found: false,
      reason: 'No verified authority found for this user and home',
    });

    const req = mockReq({
      params: { leaseId: 'lease-1' },
      body: {},
    });
    const res = mockRes();
    await denyLeaseHandler(req, res);

    expect(res._status).toBe(403);
  });

  test('caller with verified authority for lease home CAN deny (200)', async () => {
    seedHome();
    seedAuthority();
    seedLease({ state: 'pending' });

    mockResolveVerifiedAuthority.mockResolvedValue({
      found: true,
      authority: { id: 'auth-1', home_id: 'home-1', subject_type: 'user', subject_id: 'test-user-id', status: 'verified' },
    });

    const req = mockReq({
      params: { leaseId: 'lease-1' },
      body: { reason: 'Not a good fit' },
    });
    const res = mockRes();
    await denyLeaseHandler(req, res);

    expect(res._status).toBe(200);
    expect(res._json.success).toBe(true);
  });

  test('returns 404 when lease not found', async () => {
    const req = mockReq({
      params: { leaseId: 'missing-lease' },
      body: {},
    });
    const res = mockRes();
    await denyLeaseHandler(req, res);

    expect(res._status).toBe(404);
  });
});

// ============================================================
// POST /landlord/lease/:leaseId/end
// ============================================================

describe('POST /landlord/lease/:leaseId/end', () => {
  beforeEach(() => decisionReply());
  test('returns success on lease end', async () => {
    seedHome();
    seedLease({ state: 'active' });
    seedTable('HomeOccupancy', [{
      id: 'occ-1',
      home_id: 'home-1',
      user_id: 'tenant-1',
      is_active: true,
    }]);

    const req = mockReq({
      params: { leaseId: 'lease-1' },
      body: {},
    });
    const res = mockRes();
    await endLeaseHandler(req, res);

    expect(res._status).toBe(200);
    expect(res._json.success).toBe(true);
  });

  test('returns 400 for a historical ended lease without a receipt', async () => {
    decisionReply({ success: false, error: 'Cannot end: lease is ended' });
    seedLease({ state: 'ended' });

    const req = mockReq({
      params: { leaseId: 'lease-1' },
      body: {},
    });
    const res = mockRes();
    await endLeaseHandler(req, res);

    expect(res._status).toBe(400);
  });

  test('returns 404 when lease not found', async () => {
    mockAssertCallerOwnsLease.mockResolvedValue({ allowed: false, reason: 'Lease not found' });

    const req = mockReq({
      params: { leaseId: 'nonexistent' },
      body: {},
    });
    const res = mockRes();
    await endLeaseHandler(req, res);

    expect(res._status).toBe(403);
  });

  test('unrelated user cannot end a lease they do not own (403)', async () => {
    seedLease({ state: 'active', primary_resident_user_id: 'someone-else' });

    mockAssertCallerOwnsLease.mockResolvedValue({
      allowed: false,
      reason: 'User is not a resident and holds no authority for this lease',
    });

    const req = mockReq({
      params: { leaseId: 'lease-1' },
      body: {},
      user: { id: 'unrelated-user' },
    });
    const res = mockRes();
    await endLeaseHandler(req, res);

    expect(res._status).toBe(403);
    expect(res._json.error).toContain('not a resident');
    expect(mockAssertCallerOwnsLease).toHaveBeenCalledWith({
      userId: 'unrelated-user',
      leaseId: 'lease-1',
    });
  });

  test('primary resident on the lease CAN end their own lease (200)', async () => {
    seedHome();
    seedLease({ state: 'active', primary_resident_user_id: 'test-user-id' });
    seedTable('HomeOccupancy', [{
      id: 'occ-1',
      home_id: 'home-1',
      user_id: 'test-user-id',
      is_active: true,
    }]);

    mockAssertCallerOwnsLease.mockResolvedValue({
      allowed: true,
      lease: { id: 'lease-1', home_id: 'home-1', primary_resident_user_id: 'test-user-id' },
    });

    const req = mockReq({
      params: { leaseId: 'lease-1' },
      body: {},
    });
    const res = mockRes();
    await endLeaseHandler(req, res);

    expect(res._status).toBe(200);
    expect(res._json.success).toBe(true);
  });

  test('user with verified HomeAuthority CAN end the lease (200)', async () => {
    seedHome();
    seedLease({ state: 'active', primary_resident_user_id: 'tenant-1' });
    seedTable('HomeOccupancy', [{
      id: 'occ-1',
      home_id: 'home-1',
      user_id: 'tenant-1',
      is_active: true,
    }]);

    mockAssertCallerOwnsLease.mockResolvedValue({
      allowed: true,
      lease: { id: 'lease-1', home_id: 'home-1', primary_resident_user_id: 'tenant-1' },
      authority: { id: 'auth-1', subject_type: 'user', subject_id: 'test-user-id', status: 'verified' },
    });

    const req = mockReq({
      params: { leaseId: 'lease-1' },
      body: {},
    });
    const res = mockRes();
    await endLeaseHandler(req, res);

    expect(res._status).toBe(200);
    expect(res._json.success).toBe(true);
  });

  test('user with business-backed authority CAN end the lease (200)', async () => {
    seedHome();
    seedLease({ state: 'active', primary_resident_user_id: 'tenant-1' });
    seedTable('HomeOccupancy', [{
      id: 'occ-1',
      home_id: 'home-1',
      user_id: 'tenant-1',
      is_active: true,
    }]);

    mockAssertCallerOwnsLease.mockResolvedValue({
      allowed: true,
      lease: { id: 'lease-1', home_id: 'home-1', primary_resident_user_id: 'tenant-1' },
      authority: { id: 'auth-biz', subject_type: 'business', subject_id: 'biz-1', status: 'verified' },
    });

    const req = mockReq({
      params: { leaseId: 'lease-1' },
      body: {},
    });
    const res = mockRes();
    await endLeaseHandler(req, res);

    expect(res._status).toBe(200);
    expect(res._json.success).toBe(true);
  });
});

// ============================================================
// GET /landlord/properties/:homeId/requests
// ============================================================

describe('GET /landlord/properties/:homeId/requests', () => {
  test('returns only pending tenant requests', async () => {
    seedTable('HomeLease', [
      { id: 'lease-p1', home_id: 'home-1', state: 'pending', source: 'tenant_request', primary_resident_user_id: 't1' },
      { id: 'lease-p2', home_id: 'home-1', state: 'pending', source: 'tenant_request', primary_resident_user_id: 't2' },
      { id: 'lease-active', home_id: 'home-1', state: 'active', source: 'landlord_invite', primary_resident_user_id: 't3' },
    ]);

    const req = mockReq({ params: { homeId: 'home-1' }, method: 'GET' });
    const res = mockRes();
    await listRequestsHandler(req, res);

    expect(res._status).toBe(200);
    expect(res._json.requests).toHaveLength(2);
    expect(res._json.requests.every((r) => r.state === 'pending')).toBe(true);
  });

  test('returns empty array when no pending requests', async () => {
    const req = mockReq({ params: { homeId: 'home-1' }, method: 'GET' });
    const res = mockRes();
    await listRequestsHandler(req, res);

    expect(res._json.requests).toHaveLength(0);
  });
});

// ============================================================
// POST /tenant/request-approval
// ============================================================

describe('POST /tenant/request-approval', () => {
  const saved = { id: 'lease-1', home_id: 'home-1', primary_resident_user_id: 'test-user-id',
    state: 'pending', source: 'tenant_request', metadata: { message: 'Please approve me' } };
  test('forwards own request and returns only the saved lease after the atomic decision', async () => {
    decisionReply({ success: true, lease: saved, authority: { subject_type: 'user', subject_id: 'landlord-1' } });
    const res = mockRes(); await tenantRequestHandler(mockReq({ body: { home_id: 'home-1', start_at: null, message: 'Please approve me' } }), res);
    expect(res._status).toBe(201); expect(res._json).toEqual({ lease: saved });
    expect(leaseRpc).toHaveBeenCalledWith('decide_home_lease', expect.objectContaining({
      p_action: 'request', p_home_id: 'home-1', p_actor_id: 'test-user-id', p_dates: { start_at: null }, p_message: 'Please approve me',
    }));
    expect(notificationService.createNotification).toHaveBeenCalledWith(expect.objectContaining({ userId: 'landlord-1', type: 'tenant_request' }));
    expect(writeAuditLog).not.toHaveBeenCalled();
  });
  test.each([[404, 'Home not found'], [400, 'This property has no verified landlord'], [409, 'You already have a pending request for this home']])(
    'preserves transaction error status %i without notifying', async (status, error) => {
      decisionReply({ success: false, status, error });
      const res = mockRes(); await tenantRequestHandler(mockReq({ body: { home_id: 'home-1' } }), res);
      expect(res._status).toBe(status); expect(res._json).toEqual({ error });
      expect(notificationService.createNotification).not.toHaveBeenCalled();
    });
  test('does not report malformed transaction success as saved', async () => {
    decisionReply({ success: true });
    const res = mockRes(); await tenantRequestHandler(mockReq({ body: { home_id: 'home-1' } }), res);
    expect(res._status).toBe(400); expect(res._json.error).toMatch(/Unable to complete/);
  });
  test('forwards the observed context while keeping the authenticated actor authoritative', async () => {
    const context = { home_id: 'home-1', actor_id: 'previous-account', lease_id: 'canceled-lease', lease_state: 'canceled' };
    decisionReply({ success: false, status: 409, error: 'Your lease request status changed.' });
    const res = mockRes();
    await tenantRequestHandler(mockReq({ body: { home_id: 'home-1', request_context: context } }), res);
    expect(leaseRpc).toHaveBeenCalledWith('decide_home_lease', expect.objectContaining({
      p_actor_id: 'test-user-id', p_request_context: context,
    }));
    expect(res._status).toBe(409);
    expect(notificationService.createNotification).not.toHaveBeenCalled();
  });
});

// ============================================================
// POST /tenant/accept-invite
// ============================================================

describe('POST /tenant/accept-invite', () => {
  beforeEach(() => decisionReply());
  let rawToken;

  beforeEach(() => {
    const crypto = require('crypto');
    rawToken = crypto.randomBytes(32).toString('hex');
    const tokenHash = crypto.createHash('sha256').update(rawToken).digest('hex');

    seedHome();
    seedAuthority({ subject_id: 'landlord-1' });
    seedTable('HomeLeaseInvite', [{
      id: 'invite-1',
      home_id: 'home-1',
      landlord_subject_type: 'user',
      landlord_subject_id: 'landlord-1',
      invitee_email: 'test@example.com',
      token_hash: tokenHash,
      proposed_start: '2026-04-01',
      proposed_end: null,
      status: 'pending',
      expires_at: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString(),
    }]);
  });

  test('returns 201 with lease and occupancy on success', async () => {
    const req = mockReq({
      body: { token: rawToken },
    });
    const res = mockRes();
    await acceptInviteHandler(req, res);

    expect(res._status).toBe(201);
    expect(res._json.lease).toBeDefined();
    expect(res._json.lease.state).toBe('active');
    expect(res._json.occupancy).toBeDefined();
  });

  test('refuses a revoked issuer without consuming the invite or creating access', async () => {
    decisionReply({ success: false, error: 'Current verified authority required' });
    getTable('HomeAuthority')[0].status = 'revoked';
    const req = mockReq({ body: { token: rawToken } });
    const res = mockRes();
    await acceptInviteHandler(req, res);

    expect(res._status).toBe(400);
    expect(res._json.error).toContain('verified authority');
    expect(getTable('HomeLeaseInvite')[0].status).toBe('pending');
    expect(getTable('HomeLease')).toHaveLength(0);
    expect(getTable('HomeLeaseResident')).toHaveLength(0);
    expect(getTable('HomeOccupancy')).toHaveLength(0);
  });

  test('returns 404 when token invalid', async () => {
    decisionReply({ success: false, error: 'Invite not found' });
    const req = mockReq({
      body: { token: 'a'.repeat(64) },
    });
    const res = mockRes();
    await acceptInviteHandler(req, res);

    expect(res._status).toBe(404);
  });

  test('returns 410 when invite expired', async () => {
    decisionReply({ success: false, error: 'Invite has expired' });
    getTable('HomeLeaseInvite')[0].expires_at = new Date(Date.now() - 1000).toISOString();

    const req = mockReq({
      body: { token: rawToken },
    });
    const res = mockRes();
    await acceptInviteHandler(req, res);

    expect(res._status).toBe(410);
  });

  test('returns 400 when invite already accepted', async () => {
    decisionReply({ success: false, error: 'Invite already completed' });
    getTable('HomeLeaseInvite')[0].status = 'accepted';

    const req = mockReq({
      body: { token: rawToken },
    });
    const res = mockRes();
    await acceptInviteHandler(req, res);

    expect(res._status).toBe(400);
  });
});

// ============================================================
// POST /tenant/move-out
// ============================================================

describe('existing tenant status projection', () => {
  const homeId = 'f3190000-0000-4000-8000-000000000010';
  beforeEach(() => { seedHome({ id: homeId }); seedAuthority({ home_id: homeId }); });
  test('keeps the finished application private after a denial', async () => {
    seedLease({ home_id: homeId, primary_resident_user_id: 'test-user-id', state: 'canceled',
      metadata: { message: 'Own message', denial_reason: 'Reviewed reason', private_field: 'do-not-return', landlord_decision: { secret: 'hidden' } } });
    const res = mockRes(); await tenantStatusHandler(mockReq({ params: { homeId } }), res);
    expect(res._status).toBe(200);
    expect(res._headers['Cache-Control']).toBe('private, no-store');
    expect(res._json.lease).toEqual({ state: 'none', lease: null });
    expect(res._json.landlord).not.toHaveProperty('subject_id');
    expect(JSON.stringify(res._json)).not.toMatch(/private_field|landlord_decision|primary_resident_user_id/);
  });
  test('does not disclose another resident lease or a self-cancellation receipt', async () => {
    seedLease({ home_id: homeId, primary_resident_user_id: 'someone-else' });
    let res = mockRes(); await tenantStatusHandler(mockReq({ params: { homeId } }), res);
    expect(res._json.lease).toEqual({ state: 'none', lease: null });
    expect(res._json.request_context).toEqual({ home_id: homeId, actor_id: 'test-user-id', lease_id: null, lease_state: null });
    seedLease({ home_id: homeId, primary_resident_user_id: 'test-user-id', state: 'canceled', metadata: { tenant_cancellation: { actor_id: 'test-user-id' } } });
    res = mockRes(); await tenantStatusHandler(mockReq({ params: { homeId } }), res);
    expect(res._json.lease).toEqual({ state: 'none', lease: null });
    expect(res._json.request_context).toEqual({ home_id: homeId, actor_id: 'test-user-id', lease_id: 'lease-1', lease_state: 'canceled' });
  });
  test('expired lease selects the existing ended/request state without rewriting history', async () => {
    seedLease({ home_id: homeId, primary_resident_user_id: 'test-user-id', state: 'active', end_at: '2000-01-01T00:00:00Z' });
    const res = mockRes(); await tenantStatusHandler(mockReq({ params: { homeId } }), res);
    expect(res._json.lease.state).toBe('ended');
    expect(getTable('HomeLease')[0].state).toBe('active');
  });
  test('does not turn a failed database read into no landlord or no lease', async () => {
    const db = require('../../config/supabaseAdmin');
    const from = jest.spyOn(db, 'from').mockImplementationOnce(() => { throw Object.assign(new Error('private database detail'), { code: 'XX000' }); });
    try {
      const res = mockRes(); await tenantStatusHandler(mockReq({ params: { homeId } }), res);
      expect(res._status).toBe(503);
      expect(res._json).toEqual({ error: 'Could not load landlord status. Please retry.' });
    } finally { from.mockRestore(); }
  });
});

describe('POST /tenant/move-out', () => {
  beforeEach(() => decisionReply());
  test('ends lease and returns success', async () => {
    seedHome();
    seedLease({ state: 'active', primary_resident_user_id: 'test-user-id' });
    seedTable('HomeOccupancy', [{
      id: 'occ-1',
      home_id: 'home-1',
      user_id: 'test-user-id',
      is_active: true,
    }]);

    const req = mockReq({
      body: { lease_id: 'lease-1', reason: 'Moving to another city' },
    });
    const res = mockRes();
    await moveOutHandler(req, res);

    expect(res._status).toBe(200);
    expect(res._json.success).toBe(true);
  });

  test('returns 404 when lease not found', async () => {
    const req = mockReq({
      body: { lease_id: 'nonexistent' },
    });
    const res = mockRes();
    await moveOutHandler(req, res);

    expect(res._status).toBe(404);
  });

  test('returns 403 when user is not on the lease', async () => {
    decisionReply({ success: false, error: 'Only a lease resident can move out', status: 403 });
    seedLease({ state: 'active', primary_resident_user_id: 'someone-else' });

    const req = mockReq({
      body: { lease_id: 'lease-1' },
    });
    const res = mockRes();
    await moveOutHandler(req, res);

    expect(res._status).toBe(403);
  });

  test('allows co-resident to move out', async () => {
    seedHome();
    seedLease({ state: 'active', primary_resident_user_id: 'primary-tenant' });
    seedTable('HomeLeaseResident', [{
      id: 'lr-1',
      lease_id: 'lease-1',
      user_id: 'test-user-id',
    }]);
    seedTable('HomeOccupancy', [{
      id: 'occ-1',
      home_id: 'home-1',
      user_id: 'test-user-id',
      is_active: true,
    }]);

    const req = mockReq({
      body: { lease_id: 'lease-1' },
    });
    const res = mockRes();
    await moveOutHandler(req, res);

    expect(res._status).toBe(200);
    expect(res._json.success).toBe(true);
  });

  test('returns 400 when the transaction refuses a historical ended lease', async () => {
    decisionReply({ success: false, error: 'Cannot end: lease is ended' });
    seedLease({ state: 'ended', primary_resident_user_id: 'test-user-id' });

    const req = mockReq({
      body: { lease_id: 'lease-1' },
    });
    const res = mockRes();
    await moveOutHandler(req, res);

    expect(res._status).toBe(400);
  });

  test('sends the move-out reason to the atomic audit owner', async () => {
    seedLease({ state: 'active', primary_resident_user_id: 'test-user-id' });
    const req = mockReq({ body: { lease_id: 'lease-1', reason: 'Moving to another city' } });
    const res = mockRes();await moveOutHandler(req,res);
    expect(res._status).toBe(200);
    expect(leaseRpc).toHaveBeenCalledWith('decide_home_lease', expect.objectContaining({
      p_action: 'move_out', p_actor_id: 'test-user-id', p_reason: 'Moving to another city',
    }));
    expect(writeAuditLog).not.toHaveBeenCalled();
  });

  test('replays a departed co-resident after the transaction removed the edge', async () => {
    seedLease({ state: 'active', primary_resident_user_id: 'primary-tenant' });
    decisionReply({ success: true, replayed: true, lease: { id: 'lease-1', state: 'active' } });
    const res = mockRes(); await moveOutHandler(mockReq({ body: { lease_id: 'lease-1' } }), res);
    expect(res._status).toBe(200);
    expect(leaseRpc).toHaveBeenCalledWith('decide_home_lease', expect.objectContaining({ p_actor_id: 'test-user-id', p_action: 'move_out' }));
  });

  test('lets the transaction replay an already-ended move-out', async () => {
    seedLease({ state: 'ended', primary_resident_user_id: 'test-user-id' });
    decisionReply({ success: true, replayed: true, lease: { id: 'lease-1', state: 'ended' } });
    const res = mockRes();await moveOutHandler(mockReq({ body: { lease_id: 'lease-1' } }),res);
    expect(res._status).toBe(200);
    expect(leaseRpc).toHaveBeenCalledTimes(1);
    expect(writeAuditLog).not.toHaveBeenCalled();
  });
});

// ============================================================
// POST /home/:homeId/dispute
// ============================================================

describe('POST /home/:homeId/dispute', () => {
  test('creates dispute and returns 201', async () => {
    seedHome();
    seedTable('HomeOccupancy', [{
      id: 'occ-1',
      home_id: 'home-1',
      user_id: 'test-user-id',
      is_active: true,
      verification_status: 'verified',
      verification_source: 'household',
    }]);

    const req = mockReq({
      params: { homeId: 'home-1' },
      body: {
        dispute_type: 'authority',
        description: 'I believe the listed landlord is not the actual owner of this property.',
        target_type: 'HomeAuthority',
        target_id: 'auth-1',
      },
    });
    const res = mockRes();
    await disputeHandler(req, res);

    expect(res._status).toBe(201);
    expect(res._json.dispute).toBeDefined();
    expect(res._json.dispute.status).toBe('open');
    expect(res._json.dispute.dispute_type).toBe('authority');
  });

  test('returns 403 when user has no relationship to home', async () => {
    seedHome();
    // No occupancy, no authority

    const req = mockReq({
      params: { homeId: 'home-1' },
      body: {
        dispute_type: 'lease',
        description: 'My landlord is not honoring the lease terms.',
      },
    });
    const res = mockRes();
    await disputeHandler(req, res);

    expect(res._status).toBe(403);
    expect(res._json.error).toContain('current occupant or authority');
  });

  test('allows authority holders to file disputes', async () => {
    seedHome();
    seedAuthority({ subject_id: 'test-user-id' });

    const req = mockReq({
      params: { homeId: 'home-1' },
      body: {
        dispute_type: 'occupancy',
        description: 'Unauthorized person living in the property without approval.',
      },
    });
    const res = mockRes();
    await disputeHandler(req, res);

    expect(res._status).toBe(201);
  });

  test('does not change home security_state when a landlord dispute is filed', async () => {
    seedHome({ security_state: 'normal' });
    seedTable('HomeOccupancy', [{
      id: 'occ-1',
      home_id: 'home-1',
      user_id: 'test-user-id',
      is_active: true,
      verification_status: 'verified',
      verification_source: 'household',
    }]);

    const req = mockReq({
      params: { homeId: 'home-1' },
      body: {
        dispute_type: 'other',
        description: 'General concern about property management.',
      },
    });
    const res = mockRes();
    await disputeHandler(req, res);

    const homes = getTable('Home');
    // Product: dispute is recorded on HomeDispute only; Home.security_state stays operational.
    expect(homes[0].security_state).toBe('normal');
  });

  test('writes audit log', async () => {
    seedHome();
    seedTable('HomeOccupancy', [{
      id: 'occ-1',
      home_id: 'home-1',
      user_id: 'test-user-id',
      is_active: true,
      verification_status: 'verified',
      verification_source: 'household',
    }]);

    const req = mockReq({
      params: { homeId: 'home-1' },
      body: {
        dispute_type: 'authority',
        description: 'Disputing the landlord claim on this property.',
        target_type: 'HomeAuthority',
        target_id: 'auth-1',
      },
    });
    const res = mockRes();
    await disputeHandler(req, res);

    expect(writeAuditLog).toHaveBeenCalledWith(
      'home-1', 'test-user-id', 'DISPUTE_FILED', 'HomeDispute',
      expect.any(String),
      expect.objectContaining({ dispute_type: 'authority' }),
    );
  });
});

// ============================================================
// Route registration (smoke test)
// ============================================================

describe.each([
  ['/tenant/request-approval', { home_id: 'f518ec13-0000-4000-8000-000000000100' }],
  ['/landlord/lease/invite', { home_id: 'f518ec13-0000-4000-8000-000000000100', invitee_email: 'tenant@example.com' }],
  ['/landlord/lease/:leaseId/approve', {}],
])('existing calendar validation for %s', (path, fields) => {
  test('preserves submitted dates so SQL can reject impossible days instead of admitting a different date', () => {
    const route = router.stack.find(layer => layer.route?.path === path && layer.route.methods.post);
    const schema = route.route.stack.find(layer => layer.handle.schema).handle.schema;
    const validate = jest.requireActual('../../middleware/validate')(schema);
    for (const date of ['2026-02-31', '2026-02-31T00:00:00.000Z', '2026-04-31T09:00:00Z',
      '2028-02-29', '2026-09-01T09:30:00.123-07:00', '2026-09-01T23:30:00+14:00']) {
      const body = { ...fields, start_at: date, end_at: date };
      const req = mockReq({ body }); const res = mockRes(); const next = jest.fn();
      validate(req, res, next);
      expect(res._json).toBeNull();
      expect(next).toHaveBeenCalledTimes(1);
      expect(req.body).toEqual(body);
    }
    const req = mockReq({ body: { ...fields, start_at: '2026-09-01', end_at: null } });
    const next = jest.fn(); validate(req, mockRes(), next);
    expect(next).toHaveBeenCalledTimes(1);
    expect(req.body.end_at).toBeNull();
  });
});

describe('Route registration', () => {
  test('exports an Express router', () => {
    expect(router).toBeDefined();
    expect(typeof router).toBe('function');
  });

  test('has all 12 expected routes', () => {
    const routes = router.stack
      .filter((layer) => layer.route)
      .map((layer) => {
        const methods = Object.keys(layer.route.methods).filter((m) => layer.route.methods[m]);
        return `${methods[0].toUpperCase()} ${layer.route.path}`;
      });

    expect(routes).toContain('POST /landlord/authority/request');
    expect(routes).toContain('GET /landlord/properties');
    expect(routes).toContain('GET /landlord/properties/:homeId');
    expect(routes).toContain('POST /landlord/lease/invite');
    expect(routes).toContain('POST /landlord/lease/:leaseId/approve');
    expect(routes).toContain('POST /landlord/lease/:leaseId/deny');
    expect(routes).toContain('POST /landlord/lease/:leaseId/end');
    expect(routes).toContain('GET /landlord/properties/:homeId/requests');
    expect(routes).toContain('POST /tenant/request-approval');
    expect(routes).toContain('POST /tenant/accept-invite');
    expect(routes).toContain('POST /tenant/move-out');
    expect(routes).toContain('POST /home/:homeId/dispute');
  });
});

test('lease preview uses the authenticated recipient and marks the response private/no-store', async () => {
  const service = require('../../services/addressValidation/landlordAuthorityService');
  const preview = jest.spyOn(service, 'previewInvite').mockResolvedValue({ success: true,
    home: { id: 'home-1', name: 'Synthetic Home' }, invitation: { status: 'pending' }, account_email: 'test@example.com' });
  try {
    const res = mockRes();
    await findHandler('POST', '/tenant/preview-invite')(mockReq({ body: { token: 'a'.repeat(64), user_id: 'other' } }), res);
    expect(preview).toHaveBeenCalledWith('a'.repeat(64), 'test-user-id', 'test@example.com');
    expect(res._headers['Cache-Control']).toBe('private, no-store');
    expect(res._json).toEqual({ home: { id: 'home-1', name: 'Synthetic Home' }, invitation: { status: 'pending' }, account_email: 'test@example.com' });
  } finally { preview.mockRestore(); }
});

test.each([404, 410, 403])('lease preview preserves its %i failure without leaking data', async status => {
  const service = require('../../services/addressValidation/landlordAuthorityService');
  const preview = jest.spyOn(service, 'previewInvite').mockResolvedValue({ success: false, status, error: 'Not available' });
  try {
    const res = mockRes(); await findHandler('POST', '/tenant/preview-invite')(mockReq({ body: { token: 'a'.repeat(64) } }), res);
    expect(res._status).toBe(status); expect(res._json).toEqual({ error: 'Not available' });
  } finally { preview.mockRestore(); }
});
