'use client';

import { useState } from 'react';
import { CONVERSATION_NOT_READY, type UseChatMessagesReturn } from '../../../hooks/useChatMessages';
import type { ChatAttachEntry } from '../ChatAttachmentMenu';
import { CHAT_ATTACH_ITEMS, type ChatAttachTarget } from './registry';

/**
 * The + menu of one conversation: its entries, and the dialogs they open. A person's conversation (`topics`) files a
 * shared task or listing under its topic; a room takes it as it is. Without a room yet, it says so instead.
 */
export function useChatAttachments({ chat, roomId, asBusinessUserId, otherName, topics = false }: {
  chat: Pick<UseChatMessagesReturn, 'sendSharedMessage' | 'setError' | 'error'>;
  roomId?: string | null;
  asBusinessUserId?: string;
  otherName?: string;
  topics?: boolean;
}) {
  const [open, setOpen] = useState<string | null>(null);
  const target: ChatAttachTarget = {
    roomId: roomId || undefined, asBusinessUserId, otherName: otherName?.trim().split(/\s+/)[0],
    // The conversation shows why a share failed.
    share: ({ topicRequest, ...message }) => { void chat.sendSharedMessage(topics ? { ...message, topicRequest } : message).catch(() => {}); },
  };
  const entries: ChatAttachEntry[] = CHAT_ATTACH_ITEMS.map(({ key, icon: Icon, label, hint }) => ({
    key, icon: <Icon className="h-4 w-4" aria-hidden />, label: label(target.otherName), hint, color: 'bg-primary-50 text-primary-700',
    // Keep a reason already on screen (why the conversation couldn't start).
    onSelect: () => (roomId ? setOpen(key) : chat.setError(chat.error || CONVERSATION_NOT_READY)) }));
  const dialogs = CHAT_ATTACH_ITEMS.map(({ key, Dialog }) => <Dialog key={key} open={open === key} onClose={() => setOpen(null)} target={target} />);
  return { entries, dialogs };
}
