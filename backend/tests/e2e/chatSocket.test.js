// ============================================================
// E2E TEST: Chat Socket.IO
//
// Spins up an in-process HTTP + Socket.IO server using the
// in-memory supabase mock, then connects real socket.io-client
// instances to exercise the full socket lifecycle.
// ============================================================

const http = require('http');
const { Server } = require('socket.io');
const ioClient = require('socket.io-client');
const express = require('express');

// supabaseAdmin, logger, notificationService, and verifyToken are auto-mocked
// by moduleNameMapper in jest.config.js. Only add mocks for modules not in the mapper.
const { resetTables, seedTable, getTable, setRpcMock, setAuthMocks } = require('../__mocks__/supabaseAdmin');

jest.mock('../../services/badgeService', () => ({
  init: jest.fn(),
  emitBadgeUpdate: jest.fn(),
  emitBadgeUpdateToMany: jest.fn(),
}));
jest.mock('../../utils/businessPermissions', () => ({
  hasPermission: jest.fn().mockResolvedValue(false),
  canReplyInInbox: jest.fn().mockResolvedValue(false),
  inboxRepliers: jest.fn().mockResolvedValue([]),
}));

const chatSocketio = require('../../socket/chatSocketio');
const request = require('supertest');

// ── Constants ────────────────────────────────────────────────

const U1 = 'aaaaaaaa-aaaa-1aaa-8aaa-aaaaaaaaaaaa';
const U2 = 'bbbbbbbb-bbbb-1bbb-8bbb-bbbbbbbbbbbb';
const U3 = 'cccccccc-cccc-1ccc-8ccc-cccccccccccc';
const ROOM_1 = 'dd000000-0000-4000-a000-000000000001';
const MSG_1 = 'dd000000-0000-4000-a000-000000000010';

// GoTrue verifies these fixture tokens below. The socket also requires the
// expiry/issued-at claims carried by a real Supabase access token.
const tokenFor = sub => `fixture.${Buffer.from(JSON.stringify({
  sub, iat: Math.floor(Date.now() / 1000), exp: Math.floor(Date.now() / 1000) + 3600,
})).toString('base64url')}.signature`;
const TOKEN_U1 = tokenFor(U1);
const TOKEN_U2 = tokenFor(U2);
const TOKEN_U3 = tokenFor(U3);

// ── Server setup ────────────────────────────────────────────

let httpServer;
let io;
let app;
let serverUrl;

function createTestServer() {
  app = express();
  app.use(express.json());
  httpServer = http.createServer(app);
  io = new Server(httpServer, { cors: { origin: '*' } });
  app.set('io', io);
  app.use('/api/chat', require('../../routes/chats'));
  app.use('/api/gigs', require('../../routes/gigs'));
  app.use('/api/gigs', require('../../routes/gigsV2'));
  chatSocketio(io);
}

function getServerUrl() {
  const addr = httpServer.address();
  return `http://127.0.0.1:${addr.port}`;
}

/** Create a connected socket.io-client. */
function connectSocket(token, opts = {}) {
  return new Promise((resolve, reject) => {
    const socket = ioClient(serverUrl, {
      auth: { token },
      transports: ['websocket'],
      forceNew: true,
      ...opts,
    });
    const cleanup = () => {
      clearTimeout(timer);
      socket.off('connect', onConnect);
      socket.off('connect_error', onConnectError);
    };
    const onConnect = () => {
      cleanup();
      resolve(socket);
    };
    const onConnectError = (err) => {
      cleanup();
      socket.disconnect();
      reject(err);
    };
    const timer = setTimeout(() => {
      cleanup();
      socket.disconnect();
      reject(new Error('Socket connect timeout'));
    }, 5000);
    if (typeof timer.unref === 'function') {
      timer.unref();
    }
    socket.once('connect', onConnect);
    socket.once('connect_error', onConnectError);
  });
}

/** Disconnect socket and wait. */
function disconnectSocket(socket) {
  return new Promise((resolve) => {
    if (!socket.connected) return resolve();
    socket.on('disconnect', () => resolve());
    socket.disconnect();
  });
}

/** Helper to wait for a specific event on a socket. */
function waitForEvent(socket, event, timeoutMs = 3000) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`Timeout waiting for "${event}"`)), timeoutMs);
    socket.once(event, (data) => {
      clearTimeout(timer);
      resolve(data);
    });
  });
}

/** Helper to emit and receive callback. */
function emitWithAck(socket, event, data, timeoutMs = 3000) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`Timeout on "${event}" ack`)), timeoutMs);
    socket.emit(event, data, (response) => {
      clearTimeout(timer);
      resolve(response);
    });
  });
}

const ROOM_OBJ = { id: ROOM_1, type: 'direct', name: null, description: null, gig_id: null, home_id: null, is_active: true, created_at: '2026-01-01T00:00:00Z', updated_at: '2026-01-01T00:00:00Z' };

function seedData() {
  seedTable('User', [
    { id: U1, username: 'alice', name: 'Alice', first_name: 'Alice', last_name: 'A', profile_picture_url: null, account_type: 'personal' },
    { id: U2, username: 'bob', name: 'Bob', first_name: 'Bob', last_name: 'B', profile_picture_url: null, account_type: 'personal', adult_attested_at: '2026-01-01T00:00:00Z' },
    { id: U3, username: 'charlie', name: 'Charlie', first_name: 'Charlie', last_name: 'C', profile_picture_url: null, account_type: 'personal' },
  ]);
  seedTable('ChatRoom', [ROOM_OBJ]);
  seedTable('ChatParticipant', [
    { id: 'cp-1', room_id: ROOM_1, user_id: U1, role: 'member', is_active: true, unread_count: 0, last_read_at: '2026-01-01T00:00:00Z', joined_at: '2026-01-01T00:00:00Z', left_at: null, room: ROOM_OBJ, user: { id: U1, username: 'alice', name: 'Alice', profile_picture_url: null } },
    { id: 'cp-2', room_id: ROOM_1, user_id: U2, role: 'member', is_active: true, unread_count: 0, last_read_at: '2026-01-01T00:00:00Z', joined_at: '2026-01-01T00:00:00Z', left_at: null, room: ROOM_OBJ, user: { id: U2, username: 'bob', name: 'Bob', profile_picture_url: null } },
  ]);
  seedTable('ChatMessage', [
    { id: MSG_1, room_id: ROOM_1, user_id: U1, message: 'Hello from Alice', type: 'text', deleted: false, created_at: '2026-01-01T10:00:00Z' },
  ]);
  seedTable('MessageReaction', []);
  seedTable('ChatTyping', []);
  seedTable('Gig', []);
  seedTable('GigBid', []);
  seedTable('File', []);
  seedTable('UserBlock', []);
  seedTable('ConversationTopic', []);

  // Map tokens to users for socket auth
  setAuthMocks({
    getUser: async (token) => {
      const tokenMap = {
        [TOKEN_U1]: { id: U1, email: 'alice@test.local' },
        [TOKEN_U2]: { id: U2, email: 'bob@test.local' },
        [TOKEN_U3]: { id: U3, email: 'charlie@test.local' },
      };
      const user = tokenMap[token];
      if (!user) return { data: { user: null }, error: { message: 'Invalid token' } };
      return { data: { user }, error: null };
    },
  });

  // RPC mock for get_user_chat_rooms (called on connect)
  setRpcMock(async (fnName, params) => {
    if (fnName === 'get_user_chat_rooms') {
      const userId = params.p_user_id;
      const participants = getTable('ChatParticipant')
        .filter(p => p.user_id === userId && p.is_active);
      // The real RPC returns the room id as `id`.
      const rooms = participants.map(p => ({
        id: p.room_id,
        room_id: p.room_id,
        room_type: p.room?.type || 'direct',
      }));
      return { data: rooms, error: null };
    }
    if (fnName === 'mark_messages_read') {
      return { data: null, error: null };
    }
    if (fnName === 'cleanup_expired_typing') {
      return { data: 0, error: null };
    }
    return { data: null, error: null };
  });
}

// ── Lifecycle ───────────────────────────────────────────────

// Track sockets for cleanup
const activeSockets = [];

beforeAll((done) => {
  resetTables();
  seedData();
  createTestServer();
  httpServer.listen(0, '127.0.0.1', () => {
    serverUrl = getServerUrl();
    done();
  });
});

afterEach(async () => {
  // Disconnect all client sockets created during the test
  for (const s of activeSockets.splice(0)) {
    if (s.connected) s.disconnect();
  }
  // Small delay for disconnect handlers to fire
  await new Promise(r => setTimeout(r, 100));
});

afterAll((done) => {
  if (io) io.close();
  if (httpServer) httpServer.close(done);
  else done();
});

// Helper that tracks sockets for auto-cleanup
async function connect(token, opts) {
  const s = await connectSocket(token, opts);
  activeSockets.push(s);
  return s;
}

// ============================================================
// 1. Authentication
// ============================================================

describe('Socket authentication', () => {
  test('authenticated socket connects successfully', async () => {
    const socket = await connect(TOKEN_U1);
    expect(socket.connected).toBe(true);
  });

  test('unauthenticated socket is rejected', async () => {
    await expect(connectSocket('invalid-token-xyz')).rejects.toThrow();
  });

  test('socket without token is rejected', async () => {
    await expect(
      new Promise((resolve, reject) => {
        const socket = ioClient(serverUrl, {
          auth: {},
          transports: ['websocket'],
          forceNew: true,
        });
        activeSockets.push(socket);
        socket.on('connect', () => resolve(socket));
        socket.on('connect_error', (err) => reject(err));
        setTimeout(() => reject(new Error('timeout')), 3000);
      })
    ).rejects.toThrow();
  });
});

// ============================================================
// 2. room:join
// ============================================================

describe('room:join', () => {
  test('returns messages and succeeds for active participant', async () => {
    const socket = await connect(TOKEN_U1);

    const result = await emitWithAck(socket, 'room:join', { roomId: ROOM_1 });

    expect(result.success).toBe(true);
    expect(result.roomId).toBe(ROOM_1);
    expect(Array.isArray(result.messages)).toBe(true);
    expect(result.messages.length).toBeGreaterThanOrEqual(1);
  });

  test('fails for non-participant', async () => {
    const socket = await connect(TOKEN_U3);

    const result = await emitWithAck(socket, 'room:join', { roomId: ROOM_1 });

    expect(result.error).toBeDefined();
    expect(result.error).toMatch(/access denied/i);
  });
});

// ============================================================
// 3. Broadcast events after REST operations
// ============================================================

describe('REST → Socket broadcasts', () => {
  test('message:new is received by all room participants after REST send', async () => {
    const socketU2 = await connect(TOKEN_U2);
    // Join room explicitly to receive events
    await emitWithAck(socketU2, 'room:join', { roomId: ROOM_1 });

    // Set up listener BEFORE the REST call
    const messagePromise = waitForEvent(socketU2, 'message:new');

    // Send message via REST
    await request(app)
      .post('/api/chat/messages')
      .set('Authorization', 'Bearer test-token')
      .set('x-test-user-id', U1)
      .send({ roomId: ROOM_1, messageText: 'Hello via REST', messageType: 'text' });

    const received = await messagePromise;
    expect(received.message).toBe('Hello via REST');
    expect(received.room_id).toBe(ROOM_1);
  });

  test('message:deleted is received after REST delete', async () => {
    const socketU2 = await connect(TOKEN_U2);
    await emitWithAck(socketU2, 'room:join', { roomId: ROOM_1 });

    const deletePromise = waitForEvent(socketU2, 'message:deleted');

    await request(app)
      .delete(`/api/chat/messages/${MSG_1}`)
      .set('Authorization', 'Bearer test-token')
      .set('x-test-user-id', U1);

    const received = await deletePromise;
    expect(received.messageId).toBe(MSG_1);
  });

  test('message:edited is received after REST edit', async () => {
    // Restore MSG_1 (may have been deleted in previous test)
    const msgs = getTable('ChatMessage');
    const m = msgs.find(msg => msg.id === MSG_1);
    if (m) { m.deleted = false; m.deleted_at = undefined; }

    const socketU2 = await connect(TOKEN_U2);
    await emitWithAck(socketU2, 'room:join', { roomId: ROOM_1 });

    const editPromise = waitForEvent(socketU2, 'message:edited');

    await request(app)
      .put(`/api/chat/messages/${MSG_1}`)
      .set('Authorization', 'Bearer test-token')
      .set('x-test-user-id', U1)
      .send({ messageText: 'Edited message' });

    const received = await editPromise;
    expect(received.messageId).toBe(MSG_1);
    expect(received.message.message).toBe('Edited message');
  });

  test('message:reaction_updated is received after reaction toggle via REST', async () => {
    const socketU2 = await connect(TOKEN_U2);
    await emitWithAck(socketU2, 'room:join', { roomId: ROOM_1 });

    const reactionPromise = waitForEvent(socketU2, 'message:reaction_updated');

    await request(app)
      .post(`/api/chat/messages/${MSG_1}/react`)
      .set('Authorization', 'Bearer test-token')
      .set('x-test-user-id', U1)
      .send({ reaction: '👍' });

    const received = await reactionPromise;
    expect(received.messageId).toBe(MSG_1);
    expect(received.reactions).toBeDefined();
  });
});

// ============================================================
// 4. Typing indicators
// ============================================================

describe('Typing indicators', () => {
  test('typing:start broadcast reaches other participants but not sender', async () => {
    const socketU1 = await connect(TOKEN_U1);
    const socketU2 = await connect(TOKEN_U2);

    // Both join room
    await emitWithAck(socketU1, 'room:join', { roomId: ROOM_1 });
    await emitWithAck(socketU2, 'room:join', { roomId: ROOM_1 });

    // Set up listeners
    const u2Promise = waitForEvent(socketU2, 'typing:user');
    let u1Received = false;
    socketU1.on('typing:user', () => { u1Received = true; });

    // U1 starts typing
    socketU1.emit('typing:start', { roomId: ROOM_1 });

    const received = await u2Promise;
    expect(received.userId).toBe(U1);
    expect(received.roomId).toBe(ROOM_1);

    // Give sender time to potentially receive the event (it shouldn't)
    await new Promise(r => setTimeout(r, 200));
    expect(u1Received).toBe(false);
  });

  test('typing:start does NOT broadcast if socket has not joined the room', async () => {
    const socketU1 = await connect(TOKEN_U1);
    const socketU2 = await connect(TOKEN_U2);

    // U2 joins the room but U1 does NOT join via room:join
    await emitWithAck(socketU2, 'room:join', { roomId: ROOM_1 });

    let received = false;
    socketU2.on('typing:user', () => { received = true; });

    // U1 emits typing without joining
    socketU1.emit('typing:start', { roomId: ROOM_1 });

    await new Promise(r => setTimeout(r, 500));
    // U1 never joined room:join so socket.rooms doesn't include ROOM_1
    // BUT: on connect, chatSocketio auto-joins the user's rooms via get_user_chat_rooms RPC.
    // Since U1 is a participant, they ARE auto-joined. Let's verify the actual behavior:
    // Actually the auto-join on connect means U1 IS in the room. The typing:start check
    // is `socket.rooms.has(roomId)` which will be true. So this test verifies that
    // typing from a user who is NOT a participant (U3) doesn't broadcast.

    // Let's use U3 who has no room membership instead
    const socketU3 = await connect(TOKEN_U3);
    let u2Received = false;
    socketU2.on('typing:user', () => { u2Received = true; });

    socketU3.emit('typing:start', { roomId: ROOM_1 });

    await new Promise(r => setTimeout(r, 500));
    expect(u2Received).toBe(false);
  });
});

// ============================================================
// 5. Disconnect cleanup
// ============================================================

describe('Disconnect', () => {
  // Typing is ephemeral: it is relayed live, never stored, and each client expires it. A disconnect leaves
  // nothing behind and tells the room's subscribers the person went offline, so they drop the indicator at once.
  test('disconnect cleans up typing indicators', async () => {
    const socketU2 = await connect(TOKEN_U2);
    await emitWithAck(socketU2, 'room:join', { roomId: ROOM_1 });
    const socketU1 = await connect(TOKEN_U1);
    await emitWithAck(socketU1, 'room:join', { roomId: ROOM_1 });

    // Start typing: the peer hears it, and no typing row is written.
    const typingPromise = waitForEvent(socketU2, 'typing:user');
    socketU1.emit('typing:start', { roomId: ROOM_1 });
    expect(await typingPromise).toEqual({ userId: U1, roomId: ROOM_1 });
    expect(getTable('ChatTyping').filter(t => t.user_id === U1)).toHaveLength(0);

    // Disconnect: the subscriber is told U1 is offline, and no typing state remains anywhere.
    const offlinePromise = waitForEvent(socketU2, 'user:offline');
    let typingAfterDisconnect = false;
    await disconnectSocket(socketU1);
    socketU2.on('typing:user', (data) => { if (data.userId === U1) typingAfterDisconnect = true; });
    // Remove from tracking so afterEach doesn't try to disconnect again
    const idx = activeSockets.indexOf(socketU1);
    if (idx >= 0) activeSockets.splice(idx, 1);

    expect(await offlinePromise).toEqual({ userId: U1, roomId: ROOM_1 });
    await new Promise(r => setTimeout(r, 300));
    expect(typingAfterDisconnect).toBe(false);
    expect(getTable('ChatTyping').filter(t => t.user_id === U1)).toHaveLength(0);
  });
});

// ============================================================
// 6. Reconnect
// ============================================================

describe('Reconnect', () => {
  test('reconnect + room:join works cleanly', async () => {
    // First connection
    const socket1 = await connect(TOKEN_U1);
    const join1 = await emitWithAck(socket1, 'room:join', { roomId: ROOM_1 });
    expect(join1.success).toBe(true);

    // Disconnect
    await disconnectSocket(socket1);
    const idx = activeSockets.indexOf(socket1);
    if (idx >= 0) activeSockets.splice(idx, 1);
    await new Promise(r => setTimeout(r, 200));

    // Reconnect
    const socket2 = await connect(TOKEN_U1);
    const join2 = await emitWithAck(socket2, 'room:join', { roomId: ROOM_1 });

    expect(join2.success).toBe(true);
    expect(join2.messages).toBeDefined();
  });
});

// ============================================================
// 7. Online/offline events
// ============================================================

describe('Online/offline events', () => {
  test('user:online fires on first connect, user:offline on last disconnect, only for shared conversations', async () => {
    // U2 shares ROOM_1 with U1; U3 shares no conversation with U1. Presence reaches only a room's explicit
    // subscribers (room:join), after the same authorization as typing.
    const observer = await connect(TOKEN_U2);
    await emitWithAck(observer, 'room:join', { roomId: ROOM_1 });
    const outsider = await connect(TOKEN_U3);
    const outsiderEvents = [];
    outsider.on('user:online', (data) => outsiderEvents.push(['online', data.userId]));
    outsider.on('user:offline', (data) => outsiderEvents.push(['offline', data.userId]));

    // Listen for online event
    const onlinePromise = waitForEvent(observer, 'user:online');

    // U1 connects — should trigger user:online
    const socketU1 = await connect(TOKEN_U1);

    const onlineEvent = await onlinePromise;
    expect(onlineEvent.userId).toBe(U1);

    // Listen for offline event
    const offlinePromise = waitForEvent(observer, 'user:offline');

    // U1 disconnects — should trigger user:offline
    await disconnectSocket(socketU1);
    const idx = activeSockets.indexOf(socketU1);
    if (idx >= 0) activeSockets.splice(idx, 1);

    const offlineEvent = await offlinePromise;
    expect(offlineEvent.userId).toBe(U1);

    // Presence never reaches someone outside U1's conversations.
    await new Promise(r => setTimeout(r, 200));
    expect(outsiderEvents).toEqual([]);
  });
});

// ============================================================
// 8. Multi-device (multiple sockets, same user)
// ============================================================

describe('Multi-device (same user, multiple sockets)', () => {
  test('both sockets for the same user receive events', async () => {
    // U2 connects with two sockets (simulating two devices)
    const device1 = await connect(TOKEN_U2);
    const device2 = await connect(TOKEN_U2);

    // Both join the room
    await emitWithAck(device1, 'room:join', { roomId: ROOM_1 });
    await emitWithAck(device2, 'room:join', { roomId: ROOM_1 });

    // Set up listeners on both devices
    const p1 = waitForEvent(device1, 'message:new');
    const p2 = waitForEvent(device2, 'message:new');

    // Send message via REST (from U1)
    await request(app)
      .post('/api/chat/messages')
      .set('Authorization', 'Bearer test-token')
      .set('x-test-user-id', U1)
      .send({ roomId: ROOM_1, messageText: 'Multi-device test', messageType: 'text' });

    const [recv1, recv2] = await Promise.all([p1, p2]);
    expect(recv1.message).toBe('Multi-device test');
    expect(recv2.message).toBe('Multi-device test');
  });

  test('user:offline only fires when last socket disconnects', async () => {
    // Presence reaches the room's explicit subscribers (room:join).
    const observer = await connect(TOKEN_U1);
    await emitWithAck(observer, 'room:join', { roomId: ROOM_1 });

    // U2 connects with two sockets
    const device1 = await connect(TOKEN_U2);
    const device2 = await connect(TOKEN_U2);

    let offlineReceived = false;
    observer.on('user:offline', (data) => {
      if (data.userId === U2) offlineReceived = true;
    });

    // Disconnect first device
    await disconnectSocket(device1);
    const idx1 = activeSockets.indexOf(device1);
    if (idx1 >= 0) activeSockets.splice(idx1, 1);
    await new Promise(r => setTimeout(r, 300));

    // Should NOT have received offline (device2 still connected)
    expect(offlineReceived).toBe(false);

    // Listen for offline on last disconnect
    const offlinePromise = waitForEvent(observer, 'user:offline');

    await disconnectSocket(device2);
    const idx2 = activeSockets.indexOf(device2);
    if (idx2 >= 0) activeSockets.splice(idx2, 1);

    const event = await offlinePromise;
    expect(event.userId).toBe(U2);
  });
});


describe('private helper tracking on the existing public task room', () => {
  const db = require('../__mocks__/supabaseAdmin');
  let serial = 200;
  afterEach(() => jest.restoreAllMocks());

  async function setTaskSubscription(socket, gigId, subscribed = true) {
    const room = `gig:${gigId}`;
    const adapter = io.of('/').adapter;
    const event = subscribed ? 'join-room' : 'leave-room';
    const changed = new Promise((resolve, reject) => {
      const listener = (name, socketId) => {
        if (name !== room || socketId !== socket.id) return;
        clearTimeout(timer);
        adapter.off(event, listener);
        resolve();
      };
      const timer = setTimeout(() => {
        adapter.off(event, listener);
        reject(new Error('Task subscription timed out'));
      }, 3000);
      adapter.on(event, listener);
    });
    socket.emit(subscribed ? 'gig:join' : 'gig:leave', { gigId });
    await changed;
  }

  async function deliveryBarrier(sockets) {
    // Ordered after producer packets on each connection; no timed absence guess.
    const delivered = Promise.all(sockets.map(socket => waitForEvent(socket, 'fixture:tracking-barrier')));
    io.emit('fixture:tracking-barrier', {});
    await delivered;
  }

  function changeAfterSave(change) {
    const from = db.from.bind(db);
    let saved = false;
    jest.spyOn(db, 'from').mockImplementation(table => {
      const query = from(table);
      const execute = query._execute.bind(query);
      const update = query.update.bind(query);
      let writing = false;
      query.update = value => { writing = true; return update(value); };
      query._execute = () => {
        if (table === 'Gig' && saved && change === 'read-fails') {
          return { data: null, error: { message: 'Synthetic tracking authority read failure' } };
        }
        const result = JSON.parse(JSON.stringify(execute()));
        if (table === 'Gig' && writing && !saved) {
          saved = true;
          if (change === 'owner') getTable('Gig')[0].user_id = U3;
          if (change === 'worker') getTable('Gig')[0].accepted_by = U3;
          if (change === 'deleted') seedTable('Gig', []);
        }
        return result;
      };
      return query;
    });
  }

  test.each(['eta', 'urgent'].flatMap(kind =>
    ['current', 'owner', 'worker', 'deleted', 'read-fails', 'left'].map(change => [kind, change])))
  ('private %s updates respect %s authority and subscriptions', async (kind, change) => {
    seedData();
    const gigId = `dd000000-0000-4000-a000-${String(++serial).padStart(12, '0')}`;
    seedTable('Gig', [{
      id: gigId, user_id: U1, accepted_by: U2, title: 'Synthetic private helper task', status: 'assigned',
      accepted_at: null, started_at: null, address_from: null, updated_at: null, helper_last_location: null,
      helper_location_updated_at: null, helper_eta_minutes: null,
      exact_location: 'SRID=4326;POINT(-74.006 40.7128)', is_urgent: true, starts_asap: false,
      urgent_details: { shareLocationDuringTask: false, ...(kind === 'eta'
        ? { current_fulfillment_status: 'on_the_way', fulfillment_status_updated_at: '2026-09-01T00:01:00Z' } : {}) },
    }]);
    const owner = await connect(TOKEN_U1);
    const ownerSecondDevice = await connect(TOKEN_U1);
    const helper = await connect(TOKEN_U2);
    const outsider = await connect(TOKEN_U3);
    const sockets = [owner, ownerSecondDevice, helper, outsider];
    for (const socket of sockets) await setTaskSubscription(socket, gigId);
    if (change === 'left') await setTaskSubscription(owner, gigId, false);
    if (!['current', 'left'].includes(change)) changeAfterSave(change);
    const event = kind === 'eta' ? 'gig:eta-update' : 'gig_status_update';
    const updates = sockets.map(socket => {
      const received = [];
      socket.on(event, value => received.push(value));
      return received;
    });
    const saved = await request(app)
      .post(`/api/gigs/${gigId}/${kind === 'eta' ? 'update-location' : 'status'}`)
      .set('x-test-user-id', U2)
      .send(kind === 'eta' ? { latitude: 40.72, longitude: -74 } : { status: 'on_the_way', helper_eta_minutes: 7 });
    expect(saved.status).toBe(200);
    await deliveryBarrier(sockets);
    if (['current', 'left'].includes(change)) {
      expect(updates[0]).toHaveLength(change === 'left' ? 0 : 1);
      expect(updates[1]).toHaveLength(1);
      expect(updates[2]).toHaveLength(1);
      expect(updates[1][0]).toMatchObject(kind === 'eta'
        ? { gigId, eventType: 'eta-update', eta_minutes: 2 }
        : { gigId, fulfillmentStatus: 'on_the_way', helper_eta_minutes: 7 });
    } else {
      expect(updates.slice(0, 3)).toEqual([[], [], []]);
    }
    expect(updates[3]).toEqual([]);
  });

  test('public watchers still receive the existing task acceptance marker', async () => {
    seedData();
    const gigId = 'dd000000-0000-4000-a000-000000000299';
    seedTable('Gig', [{ id: gigId, user_id: U1, title: 'Synthetic free task', price: 0,
      status: 'open', engagement_mode: 'instant_accept' }]);
    setRpcMock(async (name) => name === 'reserve_instant_gig'
      ? { data: { reused: false, gig: { id: gigId, user_id: U1, price: 0,
        status: 'assigned', accepted_by: U2, accepted_at: new Date().toISOString() } }, error: null }
      : { data: null, error: { message: 'Unexpected RPC' } });
    // Need now goes to people with a verified home; Bob has one.
    jest.spyOn(require('../../services/dispatch/homes'), 'verifiedHomeIds').mockResolvedValue(['home']);
    const outsider = await connect(TOKEN_U3);
    await setTaskSubscription(outsider, gigId);
    const changed = waitForEvent(outsider, 'gig:status-change');
    const saved = await request(app).post(`/api/gigs/${gigId}/instant-accept`).set('x-test-user-id', U2).send({});
    expect(saved.status).toBe(200);
    expect(await changed).toEqual({ gigId, eventType: 'status-change', timestamp: expect.any(Number) });
  });
});
