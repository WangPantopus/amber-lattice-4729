import type { ComponentType } from 'react';
import type { ChatMessage } from '@pantopus/types';

/** The message a reply answers, as its quote shows it. */
export interface ChatReplyQuote {
  senderName: string;
  text: string;
  href?: string;
}

/** One message, read once for whichever kind draws it. */
export interface ChatMessageView {
  msg: ChatMessage;
  /** `message_type`, with older task and listing shares recognised (`resolveMessageType`). */
  type: string;
  metadata: Record<string, any>;
  text: string;
  /** False when the text only stands in for the attachments ("Photo", "[1 attachment]"). */
  showText: boolean;
  /** Everything attached; `attachments` leaves out the clip that belongs to a live photo. */
  allAttachments: Record<string, any>[];
  attachments: Record<string, any>[];
  isMine: boolean;
  /** The sender's name, for a line that starts where a name should be. */
  who: string;
  /** "2:41 PM", or empty before the message has a time. */
  time: string;
  currentUserId?: string | null;
  reply?: ChatReplyQuote;
  onImageClick?: (url: string, title?: string, roomId?: string, messageId?: string) => void;
}

/**
 * How one kind of message is drawn (`registry.ts`).
 *
 * `frame` is what goes around it:
 *  - `bubble`: the sender's name, reactions, the actions menu, the reply it answers and the delivery status;
 *  - `card`: its side and its time only (a card the server writes);
 *  - `line`: nothing (a centered line).
 */
export interface ChatMessageKind {
  key: string;
  matches: (view: ChatMessageView) => boolean;
  frame: 'bubble' | 'card' | 'line';
  Component: ComponentType<{ view: ChatMessageView }>;
  /** The sender may edit the words. Only a plain message. */
  editable?: boolean;
  /** The kind draws the reply quote itself, inside its bubble. */
  drawsReply?: boolean;
  /** A kind behind a launch flag that is off shows nothing. */
  hidden?: () => boolean;
}
