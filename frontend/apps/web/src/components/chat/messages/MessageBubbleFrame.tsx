import { useState, type ReactNode } from 'react';
import { Copy, MoreHorizontal, Reply, Pencil, Trash2 } from 'lucide-react';
import type { ChatMessage } from '@pantopus/types';
import UserIdentityLink from '@/components/user/UserIdentityLink';
import { chatPersonAvatar, chatPersonHandle } from '../../../hooks/useChatMessages';
import EmojiPickerPopover from '../EmojiPickerPopover';
import MessageActionMenu, { type MessageAction } from '../MessageActionMenu';
import MessageReactionBar from '../MessageReactionBar';
import QuickReactionPicker from '../QuickReactionPicker';
import DeliveryStatus from './DeliveryStatus';
import type { ChatMessageView } from './types';

// The actions menu's size (its row of quick reactions sets the width), to keep it on screen next to its button.
const MENU_WIDTH = 304;

export interface MessageActions {
  onReact?: (messageId: string, emoji: string) => void;
  onRetry?: (messageId: string) => void;
  onRemovePending?: (messageId: string) => void;
  /** Picked from the message's actions menu: the composer replies to this message. */
  onReply?: (msg: ChatMessage) => void;
  onEdit?: (msg: ChatMessage) => void;
  onDelete?: (msg: ChatMessage) => void;
}

/** What goes around a person's message, whatever it holds: their name, reactions, the actions menu, its status. */
export default function MessageBubbleFrame({ view, actions, showSender, editable, children }: {
  view: ChatMessageView;
  actions: MessageActions;
  showSender: boolean;
  editable: boolean;
  children: ReactNode;
}) {
  const { msg, isMine, who, text: msgText, showText, time } = view;
  const { onReact, onRetry, onRemovePending, onReply, onEdit, onDelete } = actions;
  const [hovered, setHovered] = useState(false);
  const [showQuickPicker, setShowQuickPicker] = useState(false);
  const [showFullPicker, setShowFullPicker] = useState(false);
  const [menuAt, setMenuAt] = useState<{ top: number; left: number } | null>(null);
  const isOptimistic = msg._optimistic;
  const isFailed = msg._failed;

  const handleQuickReact = (emoji: string) => {
    onReact?.(msg.id, emoji);
    setShowQuickPicker(false);
  };

  const handleFullReact = (emoji: string) => {
    onReact?.(msg.id, emoji);
    setShowFullPicker(false);
    setShowQuickPicker(false);
  };

  const handleReactionBarClick = (emoji: string) => {
    onReact?.(msg.id, emoji);
  };

  const reactionTrigger = !isOptimistic && onReact && (
    <button
      type="button"
      onClick={() => setShowQuickPicker(!showQuickPicker)}
      aria-label="Add reaction"
      className={`absolute ${isMine ? '-left-8' : '-right-8'} top-0 w-7 h-7 flex items-center justify-center rounded-full bg-surface border border-app shadow-sm text-sm hover:bg-surface-muted transition-all focus-visible:opacity-100 focus-visible:scale-100 ${
        hovered || showQuickPicker ? 'opacity-100 scale-100' : 'opacity-0 scale-90'
      }`}
    >
      😊
    </button>
  );

  // Reply and Copy text, in the menu the message's actions button opens (with quick reactions on top).
  const menuActions: MessageAction[] = [
    ...(onReply ? [{ key: 'reply', label: 'Reply', icon: Reply }] : []),
    ...(showText ? [{ key: 'copy', label: 'Copy text', icon: Copy }] : []),
    ...(isMine && showText && onEdit && editable ? [{ key: 'edit', label: 'Edit', icon: Pencil }] : []),
    ...(isMine && onDelete ? [{ key: 'delete', label: 'Delete', icon: Trash2, destructive: true }] : []),
  ];
  const openMenu = (e: React.MouseEvent<HTMLButtonElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const left = Math.max(8, Math.min(isMine ? rect.right - MENU_WIDTH : rect.left, window.innerWidth - MENU_WIDTH - 8));
    const MENU_HEIGHT = 68 + menuActions.length * 40;
    const top = rect.bottom + 4 + MENU_HEIGHT > window.innerHeight ? Math.max(8, rect.top - 4 - MENU_HEIGHT) : rect.bottom + 4;
    setMenuAt({ top, left });
  };
  const handleMenuAction = (key: string) => {
    if (key === 'reply') onReply?.(msg);
    else if (key === 'edit') onEdit?.(msg);
    else if (key === 'delete') onDelete?.(msg);
    else if (key === 'copy') void navigator.clipboard?.writeText(msgText).catch(() => {});
    else if (key === 'emoji_picker') setShowFullPicker(true);
  };
  // A chat that takes no reactions still offers Copy and Delete here, in the reaction button's place.
  const actionsTrigger = !isOptimistic && !isFailed && menuActions.length > 0 && (
    <button
      type="button"
      onClick={openMenu}
      aria-label="Message actions"
      aria-haspopup="menu"
      aria-expanded={menuAt !== null}
      className={`absolute ${isMine ? (onReact ? '-left-16' : '-left-8') : (onReact ? '-right-16' : '-right-8')} top-0 w-7 h-7 flex items-center justify-center rounded-full bg-surface border border-app shadow-sm hover:bg-surface-muted transition-all focus-visible:opacity-100 focus-visible:scale-100 ${
        hovered || menuAt ? 'opacity-100 scale-100' : 'opacity-0 scale-90'
      }`}
    >
      <MoreHorizontal className="w-4 h-4 text-app-text-secondary" aria-hidden />
    </button>
  );
  const actionsMenu = actionsTrigger && (
    <MessageActionMenu
      open={menuAt !== null}
      onClose={() => setMenuAt(null)}
      onAction={handleMenuAction}
      onReact={onReact ? (emoji) => onReact(msg.id, emoji) : undefined}
      actions={menuActions}
      anchorPosition={menuAt ?? undefined}
    />
  );

  const reactionOverlays = (showQuickPicker || showFullPicker) && (
    <div className={`absolute ${isMine ? 'right-0' : 'left-0'} bottom-full mb-1 z-20`}>
      {showFullPicker ? (
        <EmojiPickerPopover
          onSelect={handleFullReact}
          onClose={() => { setShowFullPicker(false); setShowQuickPicker(false); }}
        />
      ) : (
        <QuickReactionPicker
          onSelect={handleQuickReact}
          onOpenFullPicker={() => setShowFullPicker(true)}
        />
      )}
    </div>
  );

  const reactionBar = msg.reactions && msg.reactions.length > 0 && (
    <div className={`${isMine ? 'flex justify-end' : ''}`}>
      <MessageReactionBar reactions={msg.reactions} onReact={onReact ? handleReactionBarClick : undefined} />
    </div>
  );

  return (
    <div data-chat-message-id={msg.id} className={`flex mb-1 ${isMine ? 'justify-end' : 'justify-start'}`}>
      <div
        className={`max-w-[75%] ${isMine ? 'order-1' : ''} relative`}
        onMouseEnter={() => setHovered(true)}
        onMouseLeave={() => { setHovered(false); if (!showQuickPicker && !showFullPicker) return; }}
      >
        {showSender && !isMine && (
          <div className="mb-0.5 ml-1">
            <UserIdentityLink
              userId={msg.sender?.id}
              username={chatPersonHandle(msg.sender)}
              displayName={who}
              avatarUrl={chatPersonAvatar(msg.sender)}
              textClassName="text-xs text-app-muted hover:text-primary-600 hover:underline"
            />
          </div>
        )}
        <div className="relative">
          {reactionTrigger}
          {actionsTrigger}
          {reactionOverlays}
          {children}
        </div>
        <DeliveryStatus msg={msg} isMine={isMine} time={time} onRetry={onRetry} onRemovePending={onRemovePending} />
        {reactionBar}
        {actionsMenu}
      </div>
    </div>
  );
}
