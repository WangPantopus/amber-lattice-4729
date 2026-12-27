'use client';

import { useQuery } from '@tanstack/react-query';
import { chatItems } from '@pantopus/api';
import { ChatDialog, ItemSearch } from '../items/ItemPickers';
import { rememberPicked } from '../items/itemCards';
import type { ChatAttachDialogProps, ChatAttachTarget } from './registry';

/** Tasks and listings are filed under their own topic in a person's conversation, as they always were. */
const TOPICS: Record<string, 'task' | 'listing'> = { task: 'task', listing: 'listing' };

export function sendCard(target: ChatAttachTarget, card: chatItems.ChatItemCard) {
  rememberPicked(card);
  const topicType = TOPICS[card.kind];
  target.share({
    text: card.label, metadata: { item: { kind: card.kind, id: card.id } },
    ...(topicType ? { topicRequest: { topicType, topicRefId: card.id, title: card.title } } : {}),
  });
}

export const useItemMenu = (target: ChatAttachTarget, enabled: boolean) => useQuery({
  queryKey: ['chat-items', 'menu', target.roomId ?? null, target.asBusinessUserId ?? null],
  queryFn: () => chatItems.getMenu(target.roomId!, target.asBusinessUserId),
  enabled: enabled && Boolean(target.roomId),
  staleTime: 60_000,
});

/** Something from Pantopus: search over the person's own things, newest first. */
export default function SendItem({ open, onClose, target }: ChatAttachDialogProps) {
  const menu = useItemMenu(target, open);
  if (!open) return null;
  return (
    <ChatDialog title="Send from Pantopus" onClose={onClose}>
      {menu.data && !menu.data.can_share && <p className="mx-5 mt-4 rounded-xl bg-app-surface-sunken px-3.5 py-2.5 text-sm text-app-text-secondary">{menu.data.reason}</p>}
      {menu.data && !menu.data.can_share && !menu.data.send.length ? <div className="pb-6" /> : (
        <ItemSearch roomId={target.roomId} asBusinessUserId={target.asBusinessUserId} otherName={target.otherName}
          placeholder="Search your plans, posts, businesses…" emptyText="Your plans, posts, Moments and listings show here."
          onPick={(card) => { onClose(); sendCard(target, card); }} />
      )}
    </ChatDialog>
  );
}
