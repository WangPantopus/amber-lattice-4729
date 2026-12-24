import type { ComponentType } from 'react';
import { launchFeatures } from '@/lib/featureFlags';
import type { UseChatMessagesReturn } from '../../../hooks/useChatMessages';
import ListingAttach from './ListingAttach';
import TaskAttach from './TaskAttach';

/** The conversation a picked thing goes to. */
export interface ChatAttachTarget {
  /** Sends what was picked; says so in the conversation when it can't. */
  share: (message: Parameters<UseChatMessagesReturn['sendSharedMessage']>[0]) => void;
  otherUserId?: string;
}

/** What one thing in the + menu opens: its picker, over the conversation. */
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
  offered?: () => boolean;
  Dialog: ComponentType<ChatAttachDialogProps>;
}

/**
 * What the + menu offers under photos and documents, in order. A new thing to send is one entry here and its picker
 * beside this file.
 */
export const CHAT_ATTACH_ITEMS: ChatAttachItem[] = [
  // Launch cut #4 (Open Gigs): no "Share a Task". Launch cut #3 (Marketplace): no "Share a Listing".
  { key: 'gig', icon: '💼', label: 'Share a Task', color: 'bg-purple-50 text-purple-700', offered: () => launchFeatures.openGigs, Dialog: TaskAttach },
  { key: 'listing', icon: '🏷️', label: 'Share a Listing', color: 'bg-emerald-50 text-emerald-700', offered: () => launchFeatures.marketplace, Dialog: ListingAttach },
];
