'use client';

import React from 'react';
import type { ChatMessage } from '@pantopus/types';
import { chatPersonName, extractAttachments, resolveMessageType } from '../../hooks/useChatMessages';
import MessageBubbleFrame, { type MessageActions } from './messages/MessageBubbleFrame';
import { kindOf } from './messages/registry';
import ReplyQuote from './messages/ReplyQuote';
import type { ChatMessageView, ChatReplyQuote } from './messages/types';

export type { ChatMessage, ChatReplyQuote };

interface ChatMessageBubbleProps extends MessageActions {
  currentUserId?: string | null;
  msg: ChatMessage;
  isMine: boolean;
  showSender?: boolean;
  /** Set when this message replies to one that is loaded. */
  reply?: ChatReplyQuote;
  onImageClick?: ChatMessageView['onImageClick'];
}

type MessageInputs = Pick<ChatMessageBubbleProps, 'msg' | 'isMine' | 'reply' | 'currentUserId' | 'onImageClick'>;

function messageView({ msg, isMine, reply, currentUserId, onImageClick }: MessageInputs): ChatMessageView {
  const text = msg.message_text || msg.message || msg.content || '';
  const allAttachments: Record<string, any>[] = extractAttachments(msg);
  const attachments = allAttachments.filter(a => !(a.id && a.live_photo_file_id && allAttachments.some(still => still.id && still.live_video_file_id === a.id && a.live_photo_file_id === still.id)));
  // Text the server fills in for a message that is only attachments ("Photo",
  // "Document"), or an older client's "[1 attachment]"; not a caption.
  const isAutoPlaceholder = /^(\[.+ attachments?\]|Photo|Video|Document|Media)$/i.test(text.trim());
  return {
    msg, isMine, reply, currentUserId, onImageClick, text, allAttachments, attachments,
    type: resolveMessageType(msg),
    metadata: msg.metadata || {},
    showText: Boolean(text) && !(isAutoPlaceholder && attachments.length > 0),
    who: chatPersonName(msg.sender) || 'Someone',
    time: msg.created_at ? new Date(msg.created_at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : '',
  };
}

/** One message in a conversation. What it looks like is its kind's (`messages/registry.ts`). */
function ChatMessageBubble({ msg, currentUserId, isMine, showSender = false, reply, onImageClick, ...actions }: ChatMessageBubbleProps) {
  const view = messageView({ msg, isMine, reply, currentUserId, onImageClick });
  const kind = kindOf(view);
  if (kind.hidden?.()) return null;
  const content = <kind.Component view={view} />;
  if (kind.frame === 'line') return content;
  if (kind.frame === 'card') {
    return (
      <div data-chat-message-id={msg.id} className={`flex mb-1 ${isMine ? 'justify-end' : 'justify-start'}`}>
        <div className="max-w-[85%]">
          {content}
          <div className={`text-[10px] text-app-muted mt-0.5 ${isMine ? 'text-right mr-1' : 'ml-1'}`}>{view.time}</div>
        </div>
      </div>
    );
  }
  return (
    <MessageBubbleFrame view={view} actions={actions} showSender={showSender} editable={Boolean(kind.editable)}>
      {!kind.drawsReply && <ReplyQuote reply={reply} />}
      {content}
    </MessageBubbleFrame>
  );
}

export default React.memo(ChatMessageBubble, (prev, next) => {
  return prev.msg === next.msg
    && prev.currentUserId === next.currentUserId
    && prev.isMine === next.isMine
    && prev.showSender === next.showSender
    && prev.reply?.senderName === next.reply?.senderName
    && prev.reply?.text === next.reply?.text
    && prev.reply?.href === next.reply?.href
    && prev.onReact === next.onReact
    && prev.onImageClick === next.onImageClick
    && prev.onRetry === next.onRetry
    && prev.onRemovePending === next.onRemovePending
    && prev.onReply === next.onReply
    && prev.onEdit === next.onEdit
    && prev.onDelete === next.onDelete;
});
