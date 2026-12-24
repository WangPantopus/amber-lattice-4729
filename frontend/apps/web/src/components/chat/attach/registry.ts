import type { ComponentType } from 'react';
import type { UseChatMessagesReturn } from '../../../hooks/useChatMessages';
import AskFor from './AskFor';
import SendItem from './SendItem';

/** The conversation a picked thing goes to. */
export interface ChatAttachTarget {
  /** Sends what was picked; says so in the conversation when it can't. */
  share: (message: Parameters<UseChatMessagesReturn['sendSharedMessage']>[0]) => void;
  /** Its room, once it has one: what can be sent and asked for depends on it. */
  roomId?: string;
  asBusinessUserId?: string;
  /** The other person's first name, in a one-to-one conversation. */
  otherName?: string;
}

/** What one entry in the + menu opens, over the conversation. */
export interface ChatAttachDialogProps {
  open: boolean;
  onClose: () => void;
  target: ChatAttachTarget;
}

export interface ChatAttachItem {
  key: string;
  icon: string;
  label: string;
  color: string;
  Dialog: ComponentType<ChatAttachDialogProps>;
}

/**
 * What the + menu offers under photos and documents, in order. Anything Pantopus knows how to send or ask for is behind
 * these two: the server lists it (backend/services/chatItems), so a new kind needs no entry here.
 */
export const CHAT_ATTACH_ITEMS: ChatAttachItem[] = [
  { key: 'pantopus', icon: '🏡', label: 'From Pantopus', color: 'bg-purple-50 text-purple-700', Dialog: SendItem },
  { key: 'ask', icon: '🙋', label: 'Ask for something', color: 'bg-amber-50 text-amber-700', Dialog: AskFor },
];
