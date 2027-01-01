import { getChatRoom, findOrCreateTopic, sendMessage } from '@pantopus/api/endpoints/chat';
import { uploadChatMedia } from '@pantopus/api/endpoints/upload';
import type { ChatMessage, ChatRoomWithDetails } from '@pantopus/types';
import { activateChatStorage, assertChatOutboxCapacity, consumeChatDraft, deleteChatRecords, isChatStorageActiveFor, isChatStorageCurrent, listChatRecordKeys, readChatBytes,
  readChatRecord, suspendChatStorage, writeChatRecords, type ChatDraftCommit, type ChatStorageScope } from './chatStorage';
import { onChatSessionSuspended } from './chatSession';
import { videoPoster } from './chatFiles';

/** `poster`: where a video's still is kept, or null once this browser couldn't make one. */
interface PendingFile { key: string; name: string; type: string; lastModified: number; poster?: string | null }
type UploadedFile = { id: string; mime_type?: string; original_filename?: string; file_url?: string;
  width?: number; height?: number; duration_ms?: number; thumbnail_url?: string };
export interface PendingChatSend {
  clientMessageId: string;
  roomId: string;
  otherUserId?: string;
  asBusinessUserId?: string;
  topicId?: string;
  text: string;
  messageType?: 'gig_offer' | 'listing_offer';
  metadata?: Record<string, unknown>;
  topicRequest?: { topicType: 'task' | 'listing'; topicRefId: string; title: string };
  replyToId?: string;
  createdAt: string;
  files: PendingFile[];
  uploadedFiles?: UploadedFile[];
  attempts: number;
  nextAttemptAt: number;
  state: 'queued' | 'sending' | 'failed' | 'refused';
  error?: string;
  lastStatus?: number;
}
// A person view combines rooms, but a reply may only reuse a direct room with
// the same represented identity and peer. Older room detail is not proof of
// active membership; keep the captured send until it can be verified.
export function directReplyRoomStatus(room: ChatRoomWithDetails, roomId: string, identityId: string, peerId: string): 'ready' | 'unavailable' | 'unsupported' {
  if (room.id !== roomId || (room.type || room.room_type) !== 'direct') return 'unsupported';
  const roomActive = (room as ChatRoomWithDetails & { is_active?: boolean }).is_active;
  if (roomActive === false) return 'unsupported';
  if (roomActive !== true || !Array.isArray(room.participants)) return 'unavailable';
  const members = room.participants;
  const ids = new Set(members.map((member) => member.user_id || member.user?.id));
  if (members.length !== 2 || ids.size !== 2 || !ids.has(identityId) || !ids.has(peerId)) return 'unsupported';
  if (members.some((member) => member.is_active === false || member.left_at)) return 'unsupported';
  if (members.some((member) => member.is_active !== true || !('left_at' in member))) return 'unavailable';
  return 'ready';
}

export function chatReplyRoomHref(roomId: string, asBusinessUserId?: string, messageId?: string): string {
  const params = new URLSearchParams();
  if (asBusinessUserId) params.set('asBusinessUserId', asBusinessUserId);
  if (messageId) params.set('message', messageId);
  const query = params.toString();
  return `/app/chat/${encodeURIComponent(roomId)}${query ? `?${query}` : ''}`;
}

export const REPLY_AUDIENCE_REFUSAL = 'This reply belongs to a different conversation. Open the original conversation to review its participants and reply there.';
const REPLY_AUDIENCE_PENDING = 'The original conversation could not yet be verified. Your reply is saved and will retry.';

type Listener = (pending: PendingChatSend[], accepted?: ChatMessage) => void;
let accountId: string | null = null;
let scope: ChatStorageScope | null = null;
let starting: Promise<void> | null = null;
// What this tab is sending, by conversation. Each conversation sends in order, one message at a time, and none waits for
// another's: a long video no longer holds up a text to someone else.
interface Lane { id: string; controller: AbortController; uploading: boolean }
const lanes = new Map<string, Lane>();
// The server takes two uploads at a time from one person.
const UPLOADS_AT_ONCE = 2;
const progress = new Map<string, number>(); // clientMessageId → how much of its files has left, 0 to 1
let progressPublishedAt = 0;
let timer: ReturnType<typeof setTimeout> | undefined;
let pending: PendingChatSend[] = [];
let enqueueTime = 0;
let readVersion = 0;
const storageWrites = new Map<string, Promise<void>>(); // by conversation, so rapid sends keep their order after a crash
const listeners = new Set<Listener>();
// Sends shown from the moment Send is pressed while their durable commit is
// still in progress. A failed commit removes the bubble and the composer keeps
// the text; the saved outbox stays the only source for sending and retries.
let staged: PendingChatSend[] = [];

function visible(): PendingChatSend[] {
  if (!staged.length) return pending;
  const saved = new Set(pending.map((message) => message.clientMessageId));
  return [...pending, ...staged.filter((message) => !saved.has(message.clientMessageId))];
}
function publish(accepted?: ChatMessage) { const shown = visible(); listeners.forEach((listener) => listener(shown, accepted)); }
const current = (saved: ChatStorageScope | null): saved is ChatStorageScope => !!saved && saved === scope && isChatStorageCurrent(saved);
const save = (saved: ChatStorageScope, message: PendingChatSend) => writeChatRecords(saved, [{ kind: 'outbox', key: message.clientMessageId, value: message }]);
const byOrder = (a: PendingChatSend, b: PendingChatSend) => a.createdAt.localeCompare(b.createdAt) || a.clientMessageId.localeCompare(b.clientMessageId);
/** Replace or drop one message in this tab's copy of the queue. */
function put(id: string, message: PendingChatSend | null) {
  readVersion++; // an older read still in flight must not bring the previous copy back
  const others = pending.filter((entry) => entry.clientMessageId !== id);
  pending = message ? [...others, message].sort(byOrder) : others;
}

async function readPending(saved: ChatStorageScope) {
  if (!current(saved)) return;
  const version = ++readVersion;
  const ids = await listChatRecordKeys(saved, 'outbox');
  const messages = await Promise.all(ids.map((id) => readChatRecord<PendingChatSend>(saved, 'outbox', id)));
  if (!current(saved) || version !== readVersion) return;
  pending = messages.filter((message): message is PendingChatSend => !!message && typeof message.clientMessageId === 'string'
    && typeof message.roomId === 'string' && Array.isArray(message.files)).sort(byOrder)
    // What this tab is sending right now keeps saying so.
    .map((message) => ([...lanes.values()].some((lane) => lane.id === message.clientMessageId) ? { ...message, state: 'sending' as const } : message));
  publish();
}

function schedule(delay = 0) {
  clearTimeout(timer);
  if (current(scope)) timer = setTimeout(() => { void drain(); }, delay);
}

/** Retire this tab's outbox state. `keepStorageFor` keeps an already active
 * storage scope of that same account, so its in-flight reads (a saved inbox or
 * conversation being restored) are not cancelled when the outbox starts. */
export function suspendChatOutbox(keepStorageFor?: string): void {
  clearTimeout(timer);
  for (const lane of lanes.values()) lane.controller.abort();
  lanes.clear();
  progress.clear();
  storageWrites.clear();
  window.removeEventListener('online', wake);
  window.removeEventListener('focus', wake);
  accountId = null;
  scope = null;
  starting = null;
  pending = [];
  staged = [];
  readVersion++;
  if (!keepStorageFor || !isChatStorageActiveFor(keepStorageFor)) suspendChatStorage();
  publish();
}
// A sign-out or an account switch (chatSession.ts) stops the outbox at once, in
// whichever tab and on whichever page it was started.
onChatSessionSuspended(() => suspendChatOutbox());
function wake() { void resumeChatOutbox(); }

/** One sender per conversation across this browser's tabs. `held` is false when another tab has it (with `ifAvailable`);
 * server client IDs are the fallback for browsers without Web Locks or a tab that closes during a request. */
async function withRoomLock<T>(saved: ChatStorageScope, roomId: string, work: (held: boolean) => Promise<T>, ifAvailable = false): Promise<T> {
  if (!navigator.locks) return work(true);
  const name = `pantopus-chat-outbox:${saved.account}:${roomId}`;
  return ifAvailable ? await navigator.locks.request(name, { ifAvailable: true }, (lock) => work(Boolean(lock)))
    : await navigator.locks.request(name, () => work(true));
}

export async function resumeChatOutbox(): Promise<void> {
  const saved = scope;
  if (!current(saved)) return;
  try {
    await readPending(saved);
    // The network is back, or the person is: whatever waits out a failed try goes now.
    for (const message of pending) {
      if (message.state !== 'queued' || message.lastStatus === 429 || message.nextAttemptAt <= Date.now() || lanes.has(message.roomId)) continue;
      await withRoomLock(saved, message.roomId, async (held) => {
        if (!held || !current(saved)) return;
        const kept = await readChatRecord<PendingChatSend>(saved, 'outbox', message.clientMessageId);
        if (!kept || kept.state !== 'queued' || !current(saved)) return;
        const next = { ...kept, nextAttemptAt: 0 };
        await save(saved, next);
        if (current(saved)) put(next.clientMessageId, next);
      }, true);
    }
    schedule();
  } catch { if (current(saved)) schedule(5000); }
}

export function startChatOutbox(actorId: string): Promise<void> {
  if (accountId === actorId && current(scope)) return starting ?? Promise.resolve();
  if (accountId === actorId && starting) return starting;
  // The first start after a page load used to suspend the storage scope too,
  // cancelling a saved inbox or conversation being restored for this same
  // account, so cached rows did not appear until the network answered.
  suspendChatOutbox(actorId);
  accountId = actorId;
  const attempt = activateChatStorage(actorId).then(async (saved) => {
    if (accountId !== actorId || !isChatStorageCurrent(saved)) return;
    scope = saved;
    await readPending(saved);
    if (!current(saved)) return;
    window.addEventListener('online', wake);
    window.addEventListener('focus', wake);
    void resumeChatOutbox();
  }).catch((error: unknown) => {
    if (starting === attempt) { accountId = null; scope = null; }
    throw error;
  }).finally(() => { if (starting === attempt) starting = null; });
  starting = attempt;
  return attempt;
}

export function subscribeChatOutbox(listener: Listener): () => void {
  listeners.add(listener);
  listener(visible());
  return () => { listeners.delete(listener); };
}

export async function enqueueChatSend(actorId: string, input: Omit<PendingChatSend, 'files' | 'createdAt' | 'attempts' | 'nextAttemptAt' | 'state'>, files: File[] = [], draft?: ChatDraftCommit): Promise<void> {
  await startChatOutbox(actorId);
  const saved = scope;
  if (!current(saved)) throw new Error('Sign in again before sending.');
  enqueueTime = Math.max(Date.now(), enqueueTime + 1);
  const message: PendingChatSend = { ...input, createdAt: new Date(enqueueTime).toISOString(), attempts: 0,
    nextAttemptAt: 0, state: 'queued', files: files.map((file, index) => ({ key: `${input.clientMessageId}:${index}`,
      name: file.name, type: file.type, lastModified: file.lastModified })) };
  // Show the bubble at once; sending still starts only from the saved outbox.
  staged = [...staged, message];
  publish();
  // Serialize disk commits so rapid sends retain the same order after a crash.
  const write = (storageWrites.get(input.roomId) ?? Promise.resolve()).catch(() => {}).then(async () => {
    const mutation = consumeChatDraft(draft);
    // File.size is available without allocating or encrypting the attachment.
    // A text-only send has nothing large to read first: the write below
    // enforces the same limits in its own transaction, one storage read sooner.
    if (files.length) await assertChatOutboxCapacity(saved, [
      { kind: 'outbox', key: message.clientMessageId, bytes: new TextEncoder().encode(JSON.stringify(message)).byteLength },
      ...files.map((file, index) => ({ kind: 'media' as const, key: message.files[index].key, bytes: file.size })),
    ], mutation);
    const media = await Promise.all(files.map(async (file, index) => ({ kind: 'media' as const, key: message.files[index].key, bytes: await file.arrayBuffer() })));
    // Moving the draft and its attachment bytes into the queue is one commit:
    // a reload sees either the original composer or the retained send.
    await writeChatRecords(saved, [{ kind: 'outbox', key: message.clientMessageId, value: message }, ...media], mutation);
    if (!current(saved)) return;
    // The committed copy replaces the staged bubble without a gap, and without reading the whole queue back.
    staged = staged.filter((entry) => entry !== message);
    put(message.clientMessageId, message);
    publish();
    void drain();
  });
  storageWrites.set(input.roomId, write);
  try {
    await write;
  } finally {
    if (storageWrites.get(input.roomId) === write) storageWrites.delete(input.roomId);
    if (staged.includes(message)) {
      staged = staged.filter((entry) => entry !== message);
      if (current(saved)) publish();
    }
  }
}

async function discard(saved: ChatStorageScope, message: PendingChatSend) {
  await deleteChatRecords(saved, [{ kind: 'outbox', key: message.clientMessageId },
    ...message.files.flatMap((file) => [{ kind: 'media' as const, key: file.key }, ...(file.poster ? [{ kind: 'media' as const, key: file.poster }] : [])])]);
  progress.delete(message.clientMessageId);
  if (current(saved)) { put(message.clientMessageId, null); publish(); }
}

export async function retryChatSend(id: string): Promise<void> {
  const saved = scope;
  const roomId = pending.find((entry) => entry.clientMessageId === id)?.roomId;
  if (!current(saved) || !roomId) return;
  await withRoomLock(saved, roomId, async () => {
    const message = await readChatRecord<PendingChatSend>(saved, 'outbox', id);
    // Only an explicit person-reply retry can revisit an audience refusal.
    // The worker still checks the captured room and identities before sending.
    if (!message || !current(saved) || message.state === 'refused' && !(message.replyToId && message.otherUserId)) return;
    const next = { ...message, state: 'queued' as const, nextAttemptAt: 0, attempts: 0, error: undefined };
    await save(saved, next);
    if (!current(saved)) return;
    put(id, next);
    publish();
  });
  void drain();
}

/** Messages of this account that haven't reached the server yet: signing out deletes them. */
export function waitingChatSends(): number { return visible().length; }

/** Takes a waiting message back. One whose files are still going out is stopped first. */
export async function removeChatSend(id: string): Promise<void> {
  const saved = scope;
  const roomId = pending.find((entry) => entry.clientMessageId === id)?.roomId;
  if (!current(saved) || !roomId) return;
  const lane = lanes.get(roomId);
  if (lane?.id === id && lane.uploading) lane.controller.abort();
  await withRoomLock(saved, roomId, async () => {
    const message = await readChatRecord<PendingChatSend>(saved, 'outbox', id);
    if (!current(saved)) return;
    if (message) await discard(saved, message);
    else { put(id, null); publish(); }
  });
  void drain();
}

const needsUpload = (message: PendingChatSend) => message.files.length > 0 && !message.uploadedFiles;

async function drain(): Promise<void> {
  const saved = scope;
  const actorId = accountId;
  if (!current(saved) || !actorId || !navigator.onLine) return;
  clearTimeout(timer);
  try {
    // Another tab may have added to the queue, sent from it or taken something back.
    const ids = new Set(await listChatRecordKeys(saved, 'outbox'));
    if (!current(saved)) return;
    if (ids.size !== pending.length || pending.some((message) => !ids.has(message.clientMessageId))) await readPending(saved);
  } catch {
    if (current(saved)) schedule(5000);
    return;
  }
  if (!current(saved)) return;
  const heads = new Map<string, PendingChatSend>();
  for (const message of pending) if (message.state !== 'failed' && message.state !== 'refused' && !heads.has(message.roomId)) heads.set(message.roomId, message);
  let next = Infinity;
  for (const [roomId, message] of heads) {
    if (lanes.has(roomId)) continue; // it looks again when it's done
    if (message.nextAttemptAt > Date.now()) { next = Math.min(next, message.nextAttemptAt); continue; }
    if (needsUpload(message) && [...lanes.values()].filter((lane) => lane.uploading).length >= UPLOADS_AT_ONCE) continue;
    void sendHead(saved, actorId, message);
  }
  if (Number.isFinite(next)) schedule(Math.max(250, next - Date.now()));
}

async function sendHead(saved: ChatStorageScope, actorId: string, head: PendingChatSend): Promise<void> {
  const lane: Lane = { id: head.clientMessageId, controller: new AbortController(), uploading: needsUpload(head) };
  lanes.set(head.roomId, lane);
  let wait = 0;
  try {
    await withRoomLock(saved, head.roomId, async (held) => {
      if (!held) { wait = 1000; return; } // another tab is sending here; the record goes when it's done
      const message = await readChatRecord<PendingChatSend>(saved, 'outbox', head.clientMessageId);
      if (!current(saved)) return;
      if (!message || message.state === 'failed' || message.state === 'refused') { put(head.clientMessageId, message); publish(); return; }
      await attempt(saved, actorId, message, lane);
    }, true);
  } catch {
    // Storage failure must not send an unretained replacement. Existing
    // commands stay on disk and are retried after the device recovers.
    wait = 5000;
  } finally {
    if (lanes.get(head.roomId) === lane) lanes.delete(head.roomId);
    progress.delete(head.clientMessageId);
  }
  if (current(saved)) { if (wait) schedule(wait); else void drain(); }
}

async function attempt(saved: ChatStorageScope, actorId: string, queued: PendingChatSend, lane: Lane): Promise<void> {
  let message: PendingChatSend = { ...queued, state: 'sending' };
  put(message.clientMessageId, message);
  publish();
  try {
    if (message.replyToId && message.otherUserId) {
      const result = await getChatRoom(message.roomId, { asBusinessUserId: message.asBusinessUserId });
      if (!current(saved)) return;
      const audience = directReplyRoomStatus(result.room, message.roomId, message.asBusinessUserId || actorId, message.otherUserId);
      if (audience !== 'ready') throw Object.assign(new Error(audience === 'unsupported' ? REPLY_AUDIENCE_REFUSAL
        : REPLY_AUDIENCE_PENDING), { statusCode: audience === 'unsupported' ? 403 : 503 });
    }
    if (message.topicRequest && message.otherUserId && !message.topicId) {
      const result = await findOrCreateTopic(message.otherUserId, message.topicRequest);
      if (!current(saved)) return;
      message = { ...message, topicId: result.topic.id };
      await save(saved, message);
    }
    if (needsUpload(message)) message = await upload(saved, message, lane);
    if (!current(saved) || lane.controller.signal.aborted) return;
    lane.uploading = false;
    const uploaded = message.uploadedFiles ?? [];
    const type = message.messageType || (uploaded.length ? (uploaded.length === 1 && uploaded[0].mime_type?.startsWith('image/') ? 'image' : 'file') : 'text');
    const result = await sendMessage({ roomId: message.roomId, messageText: message.text || undefined,
      messageType: type, metadata: message.metadata, clientMessageId: message.clientMessageId, replyToId: message.replyToId,
      topicId: message.topicId, asBusinessUserId: message.asBusinessUserId,
      ...(uploaded.length ? { fileIds: uploaded.map((file) => file.id) } : {}) });
    if (!current(saved)) return;
    // Shown as sent at once; its record goes right after (a reload in between asks again, and gets the same message).
    put(message.clientMessageId, null);
    publish(result.message);
    await discard(saved, message);
  } catch (error) {
    // Taken back while its files were going out: removeChatSend has the rest.
    if (!current(saved) || lane.controller.signal.aborted) return;
    const failure = error as { statusCode?: number; message?: string; authRefreshStatus?: string; data?: { code?: string; retryAfter?: number } };
    // The pre-bid allowance is a permanent send refusal, not a timed rate limit.
    const preBidLimited = failure.statusCode === 429 && failure.data?.code === 'PRE_BID_LIMIT';
    const rateLimited = failure.statusCode === 429 && !preBidLimited;
    // A sign-in that couldn't be renewed just now (waking from sleep, the server busy) says nothing about the message.
    const retryable = !failure.statusCode || failure.statusCode >= 500 || failure.statusCode === 408 || rateLimited
      || failure.statusCode === 401 && failure.authRefreshStatus === 'transient';
    const attempts = message.attempts + 1;
    const delay = Math.max(Number(failure.data?.retryAfter || 0) * 1000, Math.min(60_000, 1000 * 2 ** Math.min(attempts, 6))) + Math.random() * 500;
    message = { ...message, attempts, state: retryable ? 'queued' : (failure.statusCode === 403 || failure.statusCode === 404 ? 'refused' : 'failed'),
      nextAttemptAt: Date.now() + delay, error: preBidLimited ? 'Message limit reached.' : failure.message || 'Waiting for a connection.', lastStatus: failure.statusCode };
    await save(saved, message);
    if (current(saved)) { put(message.clientMessageId, message); publish(); }
  }
}

/** Uploads a message's files, and answers it with what the server made of them. */
async function upload(saved: ChatStorageScope, message: PendingChatSend, lane: Lane): Promise<PendingChatSend> {
  lane.uploading = true;
  const bytesOf = async (key: string, name: string, type: string, lastModified?: number) => {
    const bytes = await readChatBytes(saved, 'media', key);
    if (!bytes) throw Object.assign(new Error('The saved attachment is unavailable. Remove this message and select the file again.'), { statusCode: 422 });
    return new File([bytes], name, { type, ...(lastModified ? { lastModified } : {}) });
  };
  const files = await Promise.all(message.files.map((file) => bytesOf(file.key, file.name, file.type, file.lastModified)));
  // A video's still is made once and kept with it: a retry has to send the very same bytes.
  for (const [index, file] of message.files.entries()) {
    if (!file.type.startsWith('video/') || file.poster !== undefined) continue;
    const still = await videoPoster(files[index]);
    const poster = still ? `${file.key}:poster` : null;
    const next = { ...message, files: message.files.map((entry, at) => (at === index ? { ...entry, poster } : entry)) };
    await writeChatRecords(saved, [{ kind: 'outbox', key: message.clientMessageId, value: next },
      ...(still && poster ? [{ kind: 'media' as const, key: poster, bytes: await still.arrayBuffer() }] : [])]);
    message = next;
  }
  const posters = await Promise.all(message.files.map((file) => (file.poster ? bytesOf(file.poster, 'poster.jpg', 'image/jpeg') : null)));
  if (!current(saved) || lane.controller.signal.aborted) return message;
  const result = await uploadChatMedia(message.roomId, files, message.clientMessageId, { posters, signal: lane.controller.signal,
    onProgress: (fraction) => {
      progress.set(message.clientMessageId, fraction);
      if (fraction < 1 && Date.now() - progressPublishedAt < 200) return;
      progressPublishedAt = Date.now();
      if (current(saved)) publish();
    } });
  const sent = { ...message, uploadedFiles: result.media as UploadedFile[] };
  await save(saved, sent);
  return sent;
}

export function pendingChatMessage(message: PendingChatSend, actorId: string): ChatMessage {
  // A send retried on its own after a server or network failure asks nothing of
  // the person, so its reason ("Please try again") stays hidden. A rate limit's
  // wait, a reply whose conversation isn't verified yet and a final failure show theirs.
  const quietRetry = message.state === 'queued' && message.lastStatus !== 429 && message.error !== REPLY_AUDIENCE_PENDING;
  return { id: message.clientMessageId, room_id: message.roomId, user_id: message.asBusinessUserId || actorId,
    sender_id: message.asBusinessUserId || actorId, message_text: message.text, message_type: message.messageType || (message.files.length ? 'file' : 'text'), metadata: message.metadata,
    created_at: message.createdAt, topic_id: message.topicId, reply_to_id: message.replyToId,
    attachments: message.uploadedFiles || message.files.map((file) => ({ original_filename: file.name, mime_type: file.type })),
    is_edited: false, is_deleted: false, _clientMessageId: message.clientMessageId,
    _optimistic: message.state === 'queued' || message.state === 'sending', _failed: message.state === 'failed' || message.state === 'refused',
    _refused: message.state === 'refused', _outbox: true, _queued: message.state === 'queued', _error: quietRetry ? undefined : message.error,
    // How much of its files has left (0 to 1), while they are going out; taking the message back then stops them.
    _progress: message.state === 'sending' ? progress.get(message.clientMessageId) : undefined,
    _canRetryReply: Boolean(message.replyToId && message.otherUserId),
    _replyRoomHref: message.replyToId && message.otherUserId ? chatReplyRoomHref(message.roomId, message.asBusinessUserId) : undefined } as ChatMessage;
}
