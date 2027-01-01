// Every chat change reaches an open page twice: as its own event (message:new, message:edited, …), which says what
// changed, and a moment later as `sync:changed`, which only says that something did. Reading everything again for a
// change just applied cost one or two requests per message, in every open tab.

const ECHO_MS = 2_000;
const heard = new Map<string, { any: number; message: number }>(); // room → when its last event, and last new message, came

/** Live events that carry a room's change with them. */
export const ROOM_EVENTS = ['message:new', 'message:edited', 'message:deleted', 'message:reaction_updated', 'messages:read', 'messages:topic_read'];

export function noteRoomEvent(event: string, payload: unknown): void {
  const data = payload as { room_id?: unknown; roomId?: unknown; message?: { room_id?: unknown } } | null;
  const room = data?.room_id ?? data?.roomId ?? data?.message?.room_id;
  if (typeof room !== 'string') return;
  const now = Date.now();
  heard.set(room.toLowerCase(), { any: now, message: event === 'message:new' ? now : heard.get(room.toLowerCase())?.message ?? 0 });
  if (heard.size > 500) heard.delete(heard.keys().next().value!);
}

/** Whether these topics only repeat what the rooms' own events just said. `newMessagesOnly`: every one was a new message. */
export function isRoomEcho(topics: string[], { newMessagesOnly = false } = {}): boolean {
  const rooms = topics.filter((topic) => topic.startsWith('chat:')).map((topic) => topic.slice(5).toLowerCase());
  if (!rooms.length || topics.some((topic) => topic !== 'chats' && !topic.startsWith('chat:'))) return false;
  return rooms.every((room) => Date.now() - (heard.get(room)?.[newMessagesOnly ? 'message' : 'any'] ?? 0) < ECHO_MS);
}
