'use client';

import { useState } from 'react';
import { CONVERSATION_NOT_READY, type UseChatMessagesReturn } from '../../../hooks/useChatMessages';
import type { ChatAttachEntry } from '../ChatAttachmentMenu';
import { CHAT_ATTACH_ITEMS, type ChatAttachTarget } from './registry';

/**
 * The + menu of one conversation: its entries, and the pickers they open. A person's conversation (`otherUserId`,
 * `topics`) files what is shared under its topic and needs its room first; a room takes it as it is.
 */
export function useChatAttachments({ chat, otherUserId, topics = false, ready = true }: {
  chat: Pick<UseChatMessagesReturn, 'sendSharedMessage' | 'setError' | 'error'>;
  otherUserId?: string;
  topics?: boolean;
  ready?: boolean;
}) {
  const [open, setOpen] = useState<string | null>(null);
  const target: ChatAttachTarget = {
    otherUserId,
    share: ({ topicRequest, ...message }) => {
      if (!ready) {
        // Keep a reason already on screen (why the conversation couldn't start).
        if (topics) chat.setError(chat.error || CONVERSATION_NOT_READY);
        return;
      }
      // The conversation shows why a share failed.
      void chat.sendSharedMessage(topics ? { ...message, topicRequest } : message).catch(() => {});
    },
  };
  const items = CHAT_ATTACH_ITEMS.filter((item) => item.offered?.() ?? true);
  const entries: ChatAttachEntry[] = items.map(({ key, icon, label, color }) => ({ key, icon, label, color, onSelect: () => setOpen(key) }));
  const dialogs = items.map(({ key, Dialog }) => <Dialog key={key} open={open === key} onClose={() => setOpen(null)} target={target} />);
  return { entries, dialogs };
}
