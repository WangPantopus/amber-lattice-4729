import type { gigs } from '@pantopus/api';

/**
 * Where a task's chat opens. Someone who asks has a conversation of their own with the poster, opened at this task so
 * the poster reads what the message is about. The poster and the picked helper have the task's room, which a business's
 * owner and staff open as the business.
 */
export function gigChatHref(room: gigs.GigChatRoom | null | undefined): string | null {
  if (!room?.roomId) return null;
  if (room.isDirect && room.gigOwnerId) {
    return `/app/chat/conversation/${room.gigOwnerId}${room.topicId ? `?topic=${encodeURIComponent(room.topicId)}` : ''}`;
  }
  return `/app/chat/${room.roomId}${room.asBusinessUserId ? `?asBusinessUserId=${encodeURIComponent(room.asBusinessUserId)}` : ''}`;
}
