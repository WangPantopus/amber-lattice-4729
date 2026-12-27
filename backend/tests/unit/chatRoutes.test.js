// ============================================================
// TEST: Chat REST API Routes
//
// Unit tests for the chat system REST endpoints in routes/chats.js.
// ============================================================

const { resetTables, seedTable, getTable, setRpcMock } = require('../__mocks__/supabaseAdmin');

jest.setTimeout(15000);

// ── Mock logger ──────────────────────────────────────────────
jest.mock('../../utils/logger', () => ({
  info: jest.fn(),
  warn: jest.fn(),
  error: jest.fn(),
  debug: jest.fn(),
}));

// ── Mock verifyToken ─────────────────────────────────────────
jest.mock('../../middleware/verifyToken', () => (req, _res, next) => {
  if (req.headers['x-test-user-id']) {
    req.user = { id: req.headers['x-test-user-id'], role: 'user' };
  } else {
    req.user = { id: 'aaaaaaaa-aaaa-1aaa-8aaa-aaaaaaaaaaaa', role: 'user' };
  }
  next();
});

// ── Mock badgeService ────────────────────────────────────────
jest.mock('../../services/badgeService', () => ({
  init: jest.fn(),
  emitBadgeUpdate: jest.fn(),
  emitBadgeUpdateToMany: jest.fn(),
}));

// ── Mock businessPermissions ─────────────────────────────────
jest.mock('../../utils/businessPermissions', () => ({
  hasPermission: jest.fn().mockResolvedValue(false),
  canReplyInInbox: jest.fn().mockResolvedValue(false),
  inboxRepliers: jest.fn().mockResolvedValue([]),
}));

const express = require('express');
const request = require('supertest');
const badgeService = require('../../services/badgeService');

// ── Constants ────────────────────────────────────────────────
const U1 = 'aaaaaaaa-aaaa-1aaa-8aaa-aaaaaaaaaaaa';
const U2 = 'bbbbbbbb-bbbb-1bbb-8bbb-bbbbbbbbbbbb';
const U3 = 'cccccccc-cccc-1ccc-8ccc-cccccccccccc';
const ROOM_D = 'dddddddd-dddd-1ddd-8ddd-dddddddddddd';
const ROOM_G = 'eeeeeeee-eeee-1eee-8eee-eeeeeeeeeeee';
const GIG_1 = 'ffffffff-ffff-1fff-8fff-ffffffffffff';
const FILE_1 = '11111111-1111-1111-8111-111111111111';
const FILE_OTHER = '22222222-2222-1222-8222-222222222222';
const MSG_ORIG = '33333333-3333-1333-8333-333333333333';

function createApp() {
  const app = express();
  app.use(express.json());
  const mockIo = {
    to: jest.fn().mockReturnThis(),
    emit: jest.fn(),
  };
  app.set('io', mockIo);
  app.use('/api/chat', require('../../routes/chats'));
  // Committed messages fan out through the realtime service, which the socket server starts with the app's io.
  require('../../services/chatRealtime').init(mockIo);
  return { app, mockIo };
}

// Committed changes fan out asynchronously, and an earlier test's delivery can still arrive. Wait for the emit that
// matches, and report the connection io.to() named for it (the call made just before that emit).
async function deliveredTo(mockIo, matches) {
  const find = () => mockIo.emit.mock.calls.findIndex((call) => matches(...call));
  for (let i = 0; i < 400 && find() < 0; i += 1) await new Promise((r) => setTimeout(r, 5));
  const index = find();
  if (index < 0) return null;
  const emitted = mockIo.emit.mock.invocationCallOrder[index];
  const toIndex = mockIo.to.mock.invocationCallOrder.findLastIndex((order) => order < emitted);
  return { target: mockIo.to.mock.calls[toIndex]?.[0], payload: mockIo.emit.mock.calls[index][1] };
}

// ── Seed data ────────────────────────────────────────────────
const ROOM_DIRECT = {
  id: ROOM_D,
  type: 'direct',
  name: null,
  description: null,
  gig_id: null,
  home_id: null,
  is_active: true,
  created_at: '2026-01-01T00:00:00Z',
  updated_at: '2026-01-01T00:00:00Z',
};

const ROOM_GIG = {
  id: ROOM_G,
  type: 'gig',
  name: 'Gig Chat',
  description: null,
  gig_id: GIG_1,
  home_id: null,
  is_active: true,
  created_at: '2026-01-01T00:00:00Z',
  updated_at: '2026-01-01T00:00:00Z',
};

const USER_1 = {
  id: U1,
  username: 'alice',
  name: 'Alice Smith',
  first_name: 'Alice',
  last_name: 'Smith',
  profile_picture_url: 'https://example.com/alice.jpg',
  account_type: 'personal',
};

const USER_2 = {
  id: U2,
  username: 'bob',
  name: 'Bob Jones',
  first_name: 'Bob',
  last_name: 'Jones',
  profile_picture_url: 'https://example.com/bob.jpg',
  account_type: 'personal',
};

const USER_3 = {
  id: U3,
  username: 'charlie',
  name: 'Charlie Brown',
  first_name: 'Charlie',
  last_name: 'Brown',
  profile_picture_url: null,
  account_type: 'personal',
};

function seedBaseData() {
  seedTable('User', [USER_1, USER_2, USER_3]);
  seedTable('ChatRoom', [ROOM_DIRECT, ROOM_GIG]);
  seedTable('ChatParticipant', [
    {
      id: 'cp-1',
      room_id: ROOM_D,
      user_id: U1,
      role: 'member',
      is_active: true,
      unread_count: 0,
      last_read_at: '2026-01-01T00:00:00Z',
      joined_at: '2026-01-01T00:00:00Z',
      left_at: null,
      // Embedded join data for GET /rooms (the mock doesn't resolve FK joins)
      room: ROOM_DIRECT,
      user: USER_1,
    },
    {
      id: 'cp-2',
      room_id: ROOM_D,
      user_id: U2,
      role: 'member',
      is_active: true,
      unread_count: 2,
      last_read_at: '2026-01-01T00:00:00Z',
      joined_at: '2026-01-01T00:00:00Z',
      left_at: null,
      room: ROOM_DIRECT,
      user: USER_2,
    },
    {
      id: 'cp-3',
      room_id: ROOM_G,
      user_id: U1,
      role: 'member',
      is_active: true,
      unread_count: 0,
      last_read_at: '2026-01-01T00:00:00Z',
      joined_at: '2026-01-01T00:00:00Z',
      left_at: null,
      room: ROOM_GIG,
      user: USER_1,
    },
    {
      id: 'cp-4',
      room_id: ROOM_G,
      user_id: U2,
      role: 'member',
      is_active: true,
      unread_count: 0,
      last_read_at: '2026-01-01T00:00:00Z',
      joined_at: '2026-01-01T00:00:00Z',
      left_at: null,
      room: ROOM_GIG,
      user: USER_2,
    },
  ]);
  seedTable('ChatMessage', []);
  seedTable('Gig', []);
  seedTable('GigBid', []);
  seedTable('File', []);
  seedTable('ConversationTopic', []);
}

// The chat write limiters (12 sends per 5 s and 120 per minute per person) keep counting across this file's
// tests. Each test runs a minute after the previous one, so one test's sends never count against the next.
const realNow = Date.now.bind(Date);
let limiterClock = 0;

beforeEach(() => {
  resetTables();
  jest.clearAllMocks();
  limiterClock += 61_000;
  jest.spyOn(Date, 'now').mockImplementation(() => realNow() + limiterClock);
  seedBaseData();
});

// ============================================================
// POST /api/chat/messages — sendMessage
// ============================================================

describe('POST /api/chat/messages', () => {
  test('sends a valid text message and returns 201 with correct shape', async () => {
    const { app } = createApp();

    const res = await request(app)
      .post('/api/chat/messages')
      .set('Authorization', 'Bearer test-token')
      .send({
        roomId: ROOM_D,
        messageText: 'Hello world!',
        messageType: 'text',
      });

    expect(res.status).toBe(201);
    expect(res.body.message).toBeDefined();
    expect(res.body.message.room_id).toBe(ROOM_D);
    expect(res.body.message.message).toBe('Hello world!');
    expect(res.body.message.type).toBe('text');
    expect(res.body.message.user_id).toBe(U1);
    const messages = getTable('ChatMessage');
    expect(messages.length).toBe(1);
    expect(messages[0].message).toBe('Hello world!');
  });

  test("sends message:new to each member's open connections, with their conversation row", async () => {
    const { app, mockIo } = createApp();
    const { connectedUsers } = require('../../socket/chatSocketio');
    connectedUsers.set(U2, new Set(['socket-u2']));
    try {
      const sent = await request(app)
        .post('/api/chat/messages')
        .set('Authorization', 'Bearer test-token')
        .send({
          roomId: ROOM_D,
          messageText: 'Socket test',
          messageType: 'text',
        });
      expect(sent.status).toBe(201);
      // Delivered after the reply, once the room's members are read (normally within a few milliseconds).
      const delivery = await deliveredTo(mockIo, (event, payload) => event === 'message:new' && payload?.id === sent.body.message.id);

      expect(delivery).not.toBeNull();
      expect(delivery.target).toBe('socket-u2');
      expect(delivery.payload).toEqual(expect.objectContaining({
        message: 'Socket test',
        preview: 'Socket test',
        other_user_id: U1,
      }));
    } finally {
      connectedUsers.delete(U2);
    }
  });

  test('emits badge update to all room participants', async () => {
    const { app } = createApp();

    await request(app)
      .post('/api/chat/messages')
      .set('Authorization', 'Bearer test-token')
      .send({
        roomId: ROOM_D,
        messageText: 'Badge test',
        messageType: 'text',
      });

    expect(badgeService.emitBadgeUpdateToMany).toHaveBeenCalled();
    const calledWith = badgeService.emitBadgeUpdateToMany.mock.calls[0][0];
    // Sender (U1) is excluded from badge updates — only recipients get notified
    expect(calledWith).not.toContain(U1);
    expect(calledWith).toContain(U2);
  });

  test('returns 403 when user is not a participant', async () => {
    const { app } = createApp();

    const res = await request(app)
      .post('/api/chat/messages')
      .set('Authorization', 'Bearer test-token')
      .set('x-test-user-id', U3)
      .send({
        roomId: ROOM_D,
        messageText: 'Should not send',
        messageType: 'text',
      });

    expect(res.status).toBe(403);
    expect(res.body.error).toMatch(/not a participant/i);
    expect(getTable('ChatMessage').length).toBe(0);
  });

  test('returns 400 when Joi validation fails — missing roomId', async () => {
    const { app } = createApp();

    const res = await request(app)
      .post('/api/chat/messages')
      .set('Authorization', 'Bearer test-token')
      .send({
        messageText: 'No room',
        messageType: 'text',
      });

    expect(res.status).toBe(400);
    expect(res.body.error).toBe('Validation failed');
  });

  test('returns 400 when messageText is empty for text type', async () => {
    const { app } = createApp();

    const res = await request(app)
      .post('/api/chat/messages')
      .set('Authorization', 'Bearer test-token')
      .send({
        roomId: ROOM_D,
        messageText: '',
        messageType: 'text',
      });

    expect(res.status).toBe(400);
  });

  test('validates fileIds and builds attachment payload', async () => {
    seedTable('File', [
      {
        id: FILE_1,
        user_id: U1,
        file_url: 'https://example.com/photo.jpg',
        original_filename: 'photo.jpg',
        mime_type: 'image/jpeg',
        file_size: 12345,
        is_deleted: false,
        file_type: 'chat_file',
      },
    ]);

    const { app } = createApp();

    const res = await request(app)
      .post('/api/chat/messages')
      .set('Authorization', 'Bearer test-token')
      .send({
        roomId: ROOM_D,
        messageText: 'Check this out',
        messageType: 'image',
        fileIds: [FILE_1],
      });

    expect(res.status).toBe(201);
    expect(res.body.message.attachments).toHaveLength(1);
    expect(res.body.message.attachments[0].id).toBe(FILE_1);
    expect(res.body.message.attachments[0].mime_type).toBe('image/jpeg');
  });

  test('returns 400 when fileIds reference non-owned files', async () => {
    seedTable('File', [
      {
        id: FILE_OTHER,
        user_id: U2,
        file_url: 'https://example.com/photo.jpg',
        original_filename: 'photo.jpg',
        mime_type: 'image/jpeg',
        file_size: 12345,
        is_deleted: false,
        file_type: 'chat_file',
      },
    ]);

    const { app } = createApp();

    const res = await request(app)
      .post('/api/chat/messages')
      .set('Authorization', 'Bearer test-token')
      .send({
        roomId: ROOM_D,
        messageText: 'Check this out',
        messageType: 'image',
        fileIds: [FILE_OTHER],
      });

    expect(res.status).toBe(400);
    expect(res.body.error).toMatch(/invalid|not owned/i);
  });

  test('stores metadata when provided', async () => {
    const { app } = createApp();

    const res = await request(app)
      .post('/api/chat/messages')
      .set('Authorization', 'Bearer test-token')
      .send({
        roomId: ROOM_D,
        messageText: 'Offer message',
        messageType: 'gig_offer',
        metadata: { gigId: 'gig-123', price: 100 },
      });

    expect(res.status).toBe(201);
    const msg = getTable('ChatMessage')[0];
    expect(msg.metadata).toEqual({ gigId: 'gig-123', price: 100 });
  });

  test('links reply_to_id correctly', async () => {
    seedTable('ChatMessage', [{
      id: MSG_ORIG,
      room_id: ROOM_D,
      user_id: U2,
      message: 'Original message',
      type: 'text',
      deleted: false,
    }]);

    const { app } = createApp();

    const res = await request(app)
      .post('/api/chat/messages')
      .set('Authorization', 'Bearer test-token')
      .send({
        roomId: ROOM_D,
        messageText: 'Reply to you',
        messageType: 'text',
        replyToId: MSG_ORIG,
      });

    expect(res.status).toBe(201);
    expect(res.body.message.reply_to_id).toBe(MSG_ORIG);
  });

  test('enforces pre-bid message limit (429) for gig rooms', async () => {
    seedTable('Gig', [{
      id: GIG_1,
      user_id: U2,
      accepted_by: null,
    }]);
    seedTable('GigBid', []);

    seedTable('ChatMessage', [
      { id: 'msg-1', room_id: ROOM_G, user_id: U1, message: 'Hi 1', type: 'text', deleted: false },
      { id: 'msg-2', room_id: ROOM_G, user_id: U1, message: 'Hi 2', type: 'text', deleted: false },
      { id: 'msg-3', room_id: ROOM_G, user_id: U1, message: 'Hi 3', type: 'text', deleted: false },
    ]);

    const { app } = createApp();

    const res = await request(app)
      .post('/api/chat/messages')
      .set('Authorization', 'Bearer test-token')
      .send({
        roomId: ROOM_G,
        messageText: 'Fourth message',
        messageType: 'text',
      });

    expect(res.status).toBe(429);
    expect(res.body.code).toBe('PRE_BID_LIMIT');
    expect(res.body.messages_limit).toBe(3);
  });

  test('allows gig owner to send unlimited messages', async () => {
    seedTable('Gig', [{
      id: GIG_1,
      user_id: U1,
      accepted_by: null,
    }]);

    const { app } = createApp();

    const res = await request(app)
      .post('/api/chat/messages')
      .set('Authorization', 'Bearer test-token')
      .send({
        roomId: ROOM_G,
        messageText: 'Owner message',
        messageType: 'text',
      });

    expect(res.status).toBe(201);
  });

  test('allows accepted worker to bypass pre-bid limit', async () => {
    seedTable('Gig', [{
      id: GIG_1,
      user_id: U2,
      accepted_by: U1,
    }]);

    seedTable('ChatMessage', [
      { id: 'msg-1', room_id: ROOM_G, user_id: U1, message: 'Hi 1', type: 'text', deleted: false },
      { id: 'msg-2', room_id: ROOM_G, user_id: U1, message: 'Hi 2', type: 'text', deleted: false },
      { id: 'msg-3', room_id: ROOM_G, user_id: U1, message: 'Hi 3', type: 'text', deleted: false },
    ]);

    const { app } = createApp();

    const res = await request(app)
      .post('/api/chat/messages')
      .set('Authorization', 'Bearer test-token')
      .send({
        roomId: ROOM_G,
        messageText: 'Worker message',
        messageType: 'text',
      });

    expect(res.status).toBe(201);
  });

  // Approved: a send never marks the sender's unseen incoming messages read; only an explicit visible read boundary does.
  test("keeps the sender's unseen unread_count after sending", async () => {
    const participants = getTable('ChatParticipant');
    const p = participants.find(r => r.user_id === U1 && r.room_id === ROOM_D);
    if (p) p.unread_count = 5;

    const { app } = createApp();

    await request(app)
      .post('/api/chat/messages')
      .set('Authorization', 'Bearer test-token')
      .send({
        roomId: ROOM_D,
        messageText: 'Reset my unread',
        messageType: 'text',
      });

    const updated = getTable('ChatParticipant')
      .find(r => r.user_id === U1 && r.room_id === ROOM_D);
    expect(updated.unread_count).toBe(5);
    expect(getTable('ChatMessage').filter(m => m.message === 'Reset my unread')).toHaveLength(1);
  });

  // The room's activity time and revision advance in the inserting transaction (advance_chat_message_revision);
  // the route writes no separate room update. What the sender sees: the room moves to the top of the list, under
  // the new message.
  test('moves the room to the top of the rooms list after sending', async () => {
    seedTable('ChatMessage', [{ id: MSG_ORIG, room_id: ROOM_G, user_id: U2, message: 'Earlier gig news', type: 'text',
      deleted: false, created_at: '2026-01-05T00:00:00Z', attachments: [] }]);
    const { app } = createApp();
    const before = await request(app).get('/api/chat/rooms').set('Authorization', 'Bearer test-token');
    expect(before.body.rooms.map(r => r.id)).toEqual([ROOM_G, ROOM_D]);
    const roomBefore = { ...getTable('ChatRoom').find(r => r.id === ROOM_D) };

    const sent = await request(app)
      .post('/api/chat/messages')
      .set('Authorization', 'Bearer test-token')
      .send({
        roomId: ROOM_D,
        messageText: 'Timestamp test',
        messageType: 'text',
      });

    expect(sent.status).toBe(201);
    const after = await request(app).get('/api/chat/rooms').set('Authorization', 'Bearer test-token');
    expect(after.body.rooms.map(r => r.id)).toEqual([ROOM_D, ROOM_G]);
    expect(after.body.rooms[0].last_message_preview).toBe('Timestamp test');
    expect(after.body.rooms[0].last_message_at).toBe(sent.body.message.created_at);
    const { message_revision: _revision, ...roomFields } = getTable('ChatRoom').find(r => r.id === ROOM_D);
    const { message_revision: _before, ...roomFieldsBefore } = roomBefore;
    expect(roomFields).toEqual(roomFieldsBefore);
  });
});

// ============================================================
// GET /api/chat/rooms — list user's chat rooms
// ============================================================

describe('GET /api/chat/rooms', () => {
  test('returns rooms user is a participant in', async () => {
    seedTable('ChatMessage', [{
      id: 'msg-1',
      room_id: ROOM_D,
      user_id: U2,
      message: 'Hey Alice!',
      type: 'text',
      deleted: false,
      created_at: '2026-01-02T00:00:00Z',
      attachments: [],
    }]);

    const { app } = createApp();

    const res = await request(app)
      .get('/api/chat/rooms')
      .set('Authorization', 'Bearer test-token');

    expect(res.status).toBe(200);
    expect(res.body.rooms).toBeDefined();
    expect(Array.isArray(res.body.rooms)).toBe(true);
    expect(res.body.rooms.length).toBe(2);
    expect(res.body.total).toBe(2);
  });

  test('includes unread counts and last message preview', async () => {
    seedTable('ChatMessage', [{
      id: 'msg-1',
      room_id: ROOM_D,
      user_id: U2,
      message: 'Hey Alice!',
      type: 'text',
      deleted: false,
      created_at: '2026-01-02T00:00:00Z',
      attachments: [],
    }]);

    // The rooms endpoint pages rooms with get_user_chat_rooms and reads last-message previews with
    // get_room_previews; the shared mock answers both from the tables as their SQL does.

    const { app } = createApp();

    const res = await request(app)
      .get('/api/chat/rooms')
      .set('Authorization', 'Bearer test-token');

    expect(res.status).toBe(200);
    const directRoom = res.body.rooms.find(r => r.id === ROOM_D);
    expect(directRoom).toBeDefined();
    expect(directRoom.last_message_preview).toBe('Hey Alice!');
    expect(directRoom.unread_count).toBe(0);
  });

  test('filters rooms by type query param', async () => {
    seedTable('ChatMessage', []);

    const { app } = createApp();

    const res = await request(app)
      .get('/api/chat/rooms?type=gig')
      .set('Authorization', 'Bearer test-token');

    expect(res.status).toBe(200);
    expect(res.body.rooms.length).toBe(1);
    expect(res.body.rooms[0].room_type).toBe('gig');
  });

  test('returns other participant info for direct rooms', async () => {
    seedTable('ChatMessage', []);

    const { app } = createApp();

    const res = await request(app)
      .get('/api/chat/rooms')
      .set('Authorization', 'Bearer test-token');

    expect(res.status).toBe(200);
    const directRoom = res.body.rooms.find(r => r.id === ROOM_D);
    expect(directRoom).toBeDefined();
    expect(directRoom.other_participant_id).toBe(U2);
    expect(directRoom.other_participant_name).toBeTruthy();
  });
});

// ============================================================
// GET /api/chat/rooms/:roomId/messages — fetch messages
// ============================================================

describe('GET /api/chat/rooms/:roomId/messages', () => {
  test('returns messages for a room the user participates in', async () => {
    seedTable('ChatMessage', [
      {
        id: 'msg-1',
        room_id: ROOM_D,
        user_id: U2,
        message: 'Hello',
        type: 'text',
        deleted: false,
        created_at: '2026-01-01T10:00:00Z',
      },
      {
        id: 'msg-2',
        room_id: ROOM_D,
        user_id: U1,
        message: 'Hi back',
        type: 'text',
        deleted: false,
        created_at: '2026-01-01T11:00:00Z',
      },
    ]);

    const { app } = createApp();

    const res = await request(app)
      .get(`/api/chat/rooms/${ROOM_D}/messages`)
      .set('Authorization', 'Bearer test-token');

    expect(res.status).toBe(200);
    expect(res.body.messages).toBeDefined();
    expect(Array.isArray(res.body.messages)).toBe(true);
    expect(res.body.messages.length).toBe(2);
  });

  test('returns 403 when user is not a participant', async () => {
    const { app } = createApp();

    const res = await request(app)
      .get(`/api/chat/rooms/${ROOM_D}/messages`)
      .set('Authorization', 'Bearer test-token')
      .set('x-test-user-id', U3);

    expect(res.status).toBe(403);
    expect(res.body.error).toMatch(/access denied/i);
  });

  test('omits deleted messages from room history', async () => {
    seedTable('ChatMessage', [{
      id: 'msg-del',
      room_id: ROOM_D,
      user_id: U2,
      message: 'secret text',
      type: 'text',
      deleted: true,
      deleted_at: '2026-01-01T12:00:00Z',
      created_at: '2026-01-01T10:00:00Z',
      attachments: [{ id: 'att-1' }],
    }]);

    const { app } = createApp();

    const res = await request(app)
      .get(`/api/chat/rooms/${ROOM_D}/messages`)
      .set('Authorization', 'Bearer test-token');

    expect(res.status).toBe(200);
    expect(res.body.messages).toEqual([]);
  });

  // The page reads one row past the limit: hasMore means an older message exists, not merely a full page.
  test('includes hasMore flag only when older messages exist beyond the limit', async () => {
    seedTable('ChatMessage', [
      { id: 'msg-1', room_id: ROOM_D, user_id: U1, message: 'A', type: 'text', deleted: false, created_at: '2026-01-01T10:00:00Z' },
      { id: 'msg-2', room_id: ROOM_D, user_id: U1, message: 'B', type: 'text', deleted: false, created_at: '2026-01-01T11:00:00Z' },
    ]);

    const { app } = createApp();

    const full = await request(app)
      .get(`/api/chat/rooms/${ROOM_D}/messages?limit=2`)
      .set('Authorization', 'Bearer test-token');

    expect(full.status).toBe(200);
    expect(full.body.messages).toHaveLength(2);
    expect(full.body.hasMore).toBe(false);

    getTable('ChatMessage').push({ id: 'msg-3', room_id: ROOM_D, user_id: U1, message: 'C', type: 'text', deleted: false, created_at: '2026-01-01T12:00:00Z' });
    const res = await request(app)
      .get(`/api/chat/rooms/${ROOM_D}/messages?limit=2`)
      .set('Authorization', 'Bearer test-token');

    expect(res.status).toBe(200);
    expect(res.body.messages).toHaveLength(2);
    expect(res.body.hasMore).toBe(true);
  });
});

// ============================================================
// POST /api/chat/rooms/:roomId/read — mark room as read
// ============================================================

describe('POST /api/chat/rooms/:roomId/read', () => {
  test('marks room as read and resets unread_count', async () => {
    const participants = getTable('ChatParticipant');
    const p = participants.find(r => r.user_id === U1 && r.room_id === ROOM_D);
    if (p) p.unread_count = 5;

    const { app } = createApp();

    const res = await request(app)
      .post(`/api/chat/rooms/${ROOM_D}/read`)
      .set('Authorization', 'Bearer test-token')
      .send({});

    expect(res.status).toBe(200);
    expect(res.body.unreadCount).toBe(0);

    const updated = getTable('ChatParticipant')
      .find(r => r.user_id === U1 && r.room_id === ROOM_D);
    expect(updated.unread_count).toBe(0);
  });

  test('emits badge update after marking read', async () => {
    const { app } = createApp();

    await request(app)
      .post(`/api/chat/rooms/${ROOM_D}/read`)
      .set('Authorization', 'Bearer test-token')
      .send({});

    expect(badgeService.emitBadgeUpdateToMany).toHaveBeenCalled();
  });

  test('returns no-op for invalid (non-UUID) roomId', async () => {
    const { app } = createApp();

    const res = await request(app)
      .post('/api/chat/rooms/new/read')
      .set('Authorization', 'Bearer test-token')
      .send({});

    expect(res.status).toBe(200);
    expect(res.body.unreadCount).toBe(0);
  });
});

jest.mock('../../services/s3Service', () => ({
  uploadToS3: jest.fn(), uploadGeneral: jest.fn(), deleteFromS3: jest.fn(),
  generateS3Key: jest.fn((folder, filename, userId) => `${folder}/${userId}/${require('crypto').randomUUID()}.txt`),
  chatFileStorageReference: (...args) => jest.requireActual('../../services/s3Service').chatFileStorageReference(...args),
  chatFileObjectMetadata: (...args) => jest.requireActual('../../services/s3Service').chatFileObjectMetadata(...args),
  categorizeFile: jest.fn(() => 'document'), isAllowedType: jest.fn(() => true),
  MAX_FILE_SIZES: { document: 25 * 1024 * 1024 },
}));

// The streamed attachment path identifies content with file-type's ESM build, which Jest's CommonJS runtime
// cannot import (the suite runs without VM modules). These attachments are plain text with no file signature, so
// they get the answer file-type gives them: unidentified, which validateFileMime allows for declared non-media
// types and refuses for declared images, video and audio.
jest.mock('../../services/chatMediaUpload', () => {
  const actual = jest.requireActual('../../services/chatMediaUpload');
  const unidentified = async (file) => (/^(image|video|audio)\//.test(file.mimetype || '')
    ? { valid: false, detected: null, declared: file.mimetype } : { valid: true });
  return Object.assign((deps) => actual({ ...deps, validateFileMime: unidentified }), actual);
});

// The chat attachment route shares the existing chat File/authorization
// contract; extend this suite without a new test file.
describe('chat attachment retry identity', () => {
  const express = require('express');
  const request = require('supertest');
  const db = require('../__mocks__/supabaseAdmin');
  const s3 = require('../../services/s3Service');
  const app = express();
  app.use('/upload', require('../../routes/upload'));
  const user = 'aaaaaaaa-aaaa-1aaa-8aaa-aaaaaaaaaaaa';
  const room = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
  const key = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
  function upload(intent = key, body = 'document') {
    const r = request(app).post(`/upload/chat-media/${room}`);
    if (intent !== null) r.field('client_request_id', intent);
    return r.attach('files', Buffer.from(body), { filename: 'note.txt', contentType: 'text/plain' });
  }
  // Storage reads the streamed upload as S3 does; keep what each key received.
  const stored = new Map();
  beforeEach(() => {
    db.resetTables();
    db.seedTable('ChatParticipant', [{ id: 'p', room_id: room, user_id: user, is_active: true }]);
    db.seedTable('ChatRoom', [{ id: room, type: 'direct', is_active: true }]);
    stored.clear();
    s3.uploadToS3.mockReset().mockImplementation(async (body, objectKey) => {
      const chunks = [];
      if (Buffer.isBuffer(body)) chunks.push(body); else for await (const chunk of body) chunks.push(chunk);
      stored.set(objectKey, Buffer.concat(chunks));
      return { key: objectKey, url: 'https://storage.example/' + objectKey };
    });
    s3.uploadGeneral.mockReset().mockImplementation(async () => ({ key: require('crypto').randomUUID(), url: 'https://storage.example/file' }));
    s3.deleteFromS3.mockReset().mockResolvedValue(undefined);
  });
  test('identical retry returns one File and an authenticated proxy URL', async () => {
    const first = await upload(); const second = await upload();
    expect(first.status).toBe(200); expect(second.status).toBe(200);
    expect(second.body.media).toEqual(first.body.media);
    expect(db.getTable('File')).toHaveLength(1);
    expect(s3.uploadToS3).toHaveBeenCalledTimes(1);
    expect(first.body.media[0].file_url).toBe('/api/chat/files/' + first.body.media[0].id);
    expect(first.body.media[0]).not.toHaveProperty('metadata');
  });
  test('changed bytes and deleted Files cannot reuse an intent', async () => {
    expect((await upload()).status).toBe(200);
    expect((await upload(key, 'changed')).status).toBe(409);
    db.getTable('File')[0].is_deleted = true;
    expect((await upload()).status).toBe(409);
    expect(s3.uploadToS3).toHaveBeenCalledTimes(1);
  });
  // Approved admission: at most two attachment uploads per person run at once; the rest are refused as busy and
  // retried. Every admitted copy and every retry of the same intent lands on one File and one object.
  test('overlapping identical requests share the existing primary key', async () => {
    const responses = await Promise.all([upload(), upload(), upload(), upload()]);
    const admitted = responses.filter(r => r.status === 200);
    const busy = responses.filter(r => r.status !== 200);
    expect(admitted.length).toBeGreaterThanOrEqual(1);
    expect(admitted.length).toBeLessThanOrEqual(2);
    for (const r of busy) {
      expect(r.status).toBe(429);
      expect(r.body.code).toBe('CHAT_UPLOAD_BUSY');
      expect(r.headers['retry-after']).toBe('2');
    }
    const retried = [];
    for (let i = 0; i < busy.length; i += 1) retried.push(await upload());
    expect(retried.map(r => r.status)).toEqual(busy.map(() => 200));
    expect(new Set([...admitted, ...retried].map(r => r.body.media[0].id)).size).toBe(1);
    expect(db.getTable('File')).toHaveLength(1);
    expect(new Set(s3.uploadToS3.mock.calls.map(c => c[1])).size).toBe(1);
    expect(s3.deleteFromS3).not.toHaveBeenCalled();
  });
  test('a partial batch retries only its unfinished part', async () => {
    const realUpload = s3.uploadToS3.getMockImplementation(); let calls = 0;
    s3.uploadToS3.mockImplementation(async (...args) => { if (++calls === 2) throw new Error('storage unavailable'); return realUpload(...args); });
    const batch = () => upload().attach('files', Buffer.from('second'), { filename: 'other.txt', contentType: 'text/plain' });
    expect((await batch()).status).toBe(500);
    const retry = await batch(); expect(retry.status).toBe(200);
    expect(retry.body.media).toHaveLength(2); expect(db.getTable('File')).toHaveLength(2);
    expect(s3.uploadToS3).toHaveBeenCalledTimes(3);
  });
  test('changed batch length conflicts and membership is rechecked on retry', async () => {
    expect((await upload()).status).toBe(200);
    expect((await upload().attach('files', Buffer.from('extra'), { filename: 'other.txt', contentType: 'text/plain' })).status).toBe(409);
    db.getTable('ChatParticipant')[0].is_active = false;
    expect((await upload()).status).toBe(403);
  });
  test('invalid keys are refused and unkeyed clients retain their behavior', async () => {
    expect((await upload('invalid')).status).toBe(400);
    expect((await upload(null)).status).toBe(200); expect((await upload(null)).status).toBe(200);
    expect(db.getTable('File')).toHaveLength(2); expect(s3.uploadToS3).toHaveBeenCalledTimes(2);
  });
  test('storage provenance is server authored and binds object metadata to the File', async () => {
    const response = await upload(); expect(response.status).toBe(200);
    const file = db.getTable('File')[0], [, objectKey, , metadata] = s3.uploadToS3.mock.calls[0];
    // The upload streams from disk: hash exactly the bytes storage received, which are the bytes that were sent.
    const bytes = stored.get(objectKey);
    expect(bytes.equals(Buffer.from('document'))).toBe(true);
    expect(file.metadata).toMatchObject({ storage_contract: 'chat_upload_s3_v1', storage_key: objectKey,
      storage_sha256: require('crypto').createHash('sha256').update(bytes).digest('hex') });
    expect(metadata).toEqual({ 'pantopus-file-id': file.id, 'pantopus-owner-id': user,
      'pantopus-sha256': file.metadata.storage_sha256 });
    expect(file.metadata.storage_bucket).toBeTruthy(); expect(file.metadata.storage_namespace).toBeTruthy();
  });
});
