'use client';

import { useCallback, useEffect, useState } from 'react';
import { useChatMessages } from '../../hooks/useChatMessages';
import ChatMessageList from './ChatMessageList';
import ChatInput from './ChatInput';
import { useChatAttachments } from './attach/useChatAttachments';
import type { ChatMessage } from './ChatMessageBubble';
import { fetchMe } from '@/lib/me';
import { readCachedChatAccountId, type ChatDraftCommit } from './chatStorage';

interface MiniChatViewProps {
  roomId?: string;
  otherUserId?: string;
  name: string;
  avatar?: string;
  onBack: () => void;
  onExpand: () => void;
  onClose: () => void;
}

export default function MiniChatView({ roomId, otherUserId, name, avatar, onBack, onExpand, onClose }: MiniChatViewProps) {
  const [currentUserId, setCurrentUserId] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    let confirmed = false;
    void readCachedChatAccountId().then((id) => {
      if (!cancelled && !confirmed && id) setCurrentUserId(id);
    }).catch(() => {});
    void fetchMe().then((user) => {
      confirmed = true;
      if (!cancelled) setCurrentUserId(user?.id || null);
    }).catch(() => {});
    return () => { cancelled = true; };
  }, []);

  const chat = useChatMessages({
    roomId,
    otherUserId,
    currentUserId,
  });

  const isOwnMessage = useCallback(
    (msg: ChatMessage) => {
      const senderId = msg.user_id || msg.sender_id || msg.sender?.id;
      return senderId === currentUserId;
    },
    [currentUserId],
  );

  const handleReact = useCallback(async (messageId: string, emoji: string) => {
    await chat.reactToMessage(messageId, emoji);
  }, [chat.reactToMessage]);

  const handleSend = useCallback(async (text: string, files?: File[], draft?: ChatDraftCommit) => {
    try {
      await chat.sendMessage(text, files, draft);
    } catch (e: unknown) {
      chat.setError(e instanceof Error ? e.message : 'Failed to send');
      throw e;
    }
  }, [chat]);

  const attach = useChatAttachments({ chat, roomId: roomId || chat.resolvedRoomId, otherName: otherUserId ? name : undefined });

  return (
    <div className="flex flex-col flex-1 overflow-hidden">
      {/* Header */}
      <div className="flex items-center gap-2 px-3 py-2.5 border-b border-app">
        <button
          type="button"
          onClick={onBack}
          className="w-7 h-7 rounded-full hover:bg-surface-muted flex items-center justify-center text-app-muted transition-colors flex-shrink-0"
          aria-label="Back"
        >
          <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 19l-7-7 7-7" />
          </svg>
        </button>
        {avatar ? (
          <img src={avatar} alt="" className="w-7 h-7 rounded-full object-cover flex-shrink-0" />
        ) : (
          <div className="w-7 h-7 rounded-full bg-blue-600 text-white flex items-center justify-center text-[10px] font-bold flex-shrink-0">
            {name?.charAt(0)?.toUpperCase() || '?'}
          </div>
        )}
        <span className="font-medium text-sm text-app truncate flex-1">
          {name || 'Chat'}
        </span>
        <button
          type="button"
          onClick={onExpand}
          className="w-7 h-7 rounded-full hover:bg-surface-muted flex items-center justify-center text-app-muted transition-colors flex-shrink-0"
          title="Open full view"
        >
          <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M10 6H6a2 2 0 00-2 2v10a2 2 0 002 2h10a2 2 0 002-2v-4M14 4h6m0 0v6m0-6L10 14" />
          </svg>
        </button>
        <button
          type="button"
          onClick={onClose}
          className="w-7 h-7 rounded-full hover:bg-surface-muted flex items-center justify-center text-app-muted transition-colors flex-shrink-0"
          aria-label="Close chat"
        >
          <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
          </svg>
        </button>
      </div>

      {/* Messages — override max-w-3xl from ChatMessageList/ChatMessageBubble */}
      <div className="flex-1 overflow-hidden flex flex-col [&_.max-w-3xl]:max-w-none">
        <ChatMessageList
          currentUserId={currentUserId}
          messages={chat.messages}
          loading={chat.loading}
          // A conversation that takes no messages says why in place of the composer instead.
          error={chat.sendRefusal ? null : chat.error}
          hasMore={chat.hasMore}
          loadingOlder={chat.loadingOlder}
          onLoadOlder={chat.loadOlder}
          onVisibleMessage={chat.onVisibleMessage}
          isOwnMessage={isOwnMessage}
          onReact={handleReact}
          onRetry={chat.retryMessage}
          onRemovePending={chat.removePendingMessage}
          onEdit={chat.sendRefusal ? undefined : chat.beginEdit}
          onDelete={chat.deleteMessage}
          canChangeMessage={chat.canChangeMessage}
          onReply={chat.sendRefusal ? undefined : chat.beginReply}
        />
      </div>

      {/* Input */}
      <ChatInput
        key={chat.composerDraft.key}
        draft={chat.composerDraft}
        onSend={handleSend}
        sending={chat.sending}
        typingPeerCount={chat.typingPeerCount}
        onTypingChange={chat.onTypingChange}
        placeholder="Type a message…"
        attachments={attach.entries}
        compact
        replyingTo={chat.replyingTo}
        onCancelReply={chat.cancelReply}
        editingMessage={chat.editingMessage}
        onCancelEdit={chat.cancelEdit}
        onSaveEdit={chat.saveEdit}
        lockedNote={chat.sendRefusal}
      />

      {attach.dialogs}
    </div>
  );
}
