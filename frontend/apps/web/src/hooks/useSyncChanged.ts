'use client';

// Live updates (Instant Screens contract §8). The server's `sync:changed`
// socket event names the topics that changed for this person
// ({ topics, at }; no content, no names). Each topic marks the matching kept
// entries out of date: a screen showing one refreshes at once, the rest on
// their next visit. After the socket reconnects, Household, Messages and
// Notifications entries are marked (signals may have been missed), and coming
// back to the browser tab after 15 minutes marks everything. Screens that keep
// their own state (the Home dashboard) hear the same topics via
// lib/syncSignals.ts. Called once, in the app shell.

import { isRoomEcho } from '@/lib/chatEcho';
import { useEffect, useRef } from 'react';
import { useQueryClient, type QueryClient } from '@tanstack/react-query';
import { useSocket } from '@/contexts/SocketContext';
import { needsYouChanged } from '@/components/takenCareOf/keys';
import { queryKeys } from '@/lib/query-keys';
import { EVERYTHING, RECONNECTED, emitSyncTopics } from '@/lib/syncSignals';

const AWAY_MS = 15 * 60 * 1000;

function mark(client: QueryClient, queryKey: readonly unknown[]): void {
  void client.invalidateQueries({ queryKey });
}

function refreshChatPreferences(client: QueryClient): void {
  void client.invalidateQueries({ queryKey: ['chat', 'preferences'],
    refetchType: navigator.onLine && document.visibilityState === 'visible' ? 'active' : 'none' });
}

/** Marks what one topic covers. Unknown topics (and `mail`, dormant while Mailbox is off) are ignored. */
export function markTopic(client: QueryClient, topic: string): void {
  const split = topic.indexOf(':');
  const kind = split < 0 ? topic : topic.slice(0, split);
  const id = split < 0 ? '' : topic.slice(split + 1);
  switch (kind) {
    case 'profile': // profile:me: your profile, notification preferences and privacy settings
      mark(client, queryKeys.me());
      break;
    case 'homes':
      mark(client, queryKeys.placeMyHomes());
      // The primary read derives from this list; invalidate its source first
      // so a refetch cannot renew the old primary from a still-fresh list.
      mark(client, queryKeys.placePrimaryHome());
      mark(client, queryKeys.placeMyClaims());
      mark(client, queryKeys.hub());
      break;
    case 'home': // its dashboard copy and summary cards, and its property details; its tasks are in Needs you
      needsYouChanged(client);
      if (id) { mark(client, queryKeys.homeDashboard(id)); mark(client, queryKeys.homePropertyDetails(id)); }
      break;
    case 'place': // that home's Place sections
      if (id) void client.invalidateQueries({ predicate: (query) => query.queryKey[0] === 'place' && query.queryKey.includes(id) });
      break;
    case 'today':
      mark(client, queryKeys.hubToday());
      mark(client, ['place', 'intelligence']);
      break;
    case 'chats':
      void client.invalidateQueries({ queryKey: queryKeys.conversations(),
        refetchType: navigator.onLine && document.visibilityState === 'visible' ? 'active' : 'none' });
      break;
    case 'chat':
      if (id) { mark(client, queryKeys.chatMessages(id)); mark(client, ['chat', 'room', id]); }
      break;
    case 'notifications':
      mark(client, queryKeys.notifications());
      break;
    case 'post':
      if (id) { mark(client, queryKeys.postDetail(id)); mark(client, queryKeys.postComments(id)); }
      break;
    case 'supporttrain':
      if (id) { mark(client, queryKeys.supportTrain(id)); mark(client, queryKeys.supportTrainLists()); }
      break;
    default:
      break;
  }
}

/** How long a busy group is left to go quiet before its details are read again. */
const GROUP_QUIET_MS = 10_000;

/** A message that just reached an open group as its own event. Its details, up to 200 people, are read again when a line
 * says they changed (ChatRoomView) or once the group is quiet, not with every message somebody writes. */
function isGroupMessage(client: QueryClient, topic: string): boolean {
  return topic.startsWith('chat:') && isRoomEcho([topic], { newMessagesOnly: true })
    && client.getQueryData<{ type?: string } | null>(queryKeys.chatRoom(topic.slice(5)))?.type === 'group';
}

export function useSyncChanged(): void {
  const client = useQueryClient();
  const socket = useSocket();
  // Kept over a new socket: one that takes another's place (a renewed sign-in, another way to the server) comes after
  // a gap like any reconnect.
  const connectedBefore = useRef(false);

  useEffect(() => {
    if (!socket) return;
    let inboxRefresh: ReturnType<typeof setTimeout> | undefined;
    const quietGroups = new Map<string, ReturnType<typeof setTimeout>>();
    const changed = (payload: { topics?: unknown } | null) => {
      const topics = Array.isArray(payload?.topics) ? payload.topics.filter((t): t is string => typeof t === 'string') : [];
      topics.filter((topic) => topic !== 'chats').forEach((topic) => {
        clearTimeout(quietGroups.get(topic));
        quietGroups.delete(topic);
        if (!isGroupMessage(client, topic)) { markTopic(client, topic); return; }
        // It may be more than the message: being removed right after one comes with no line of its own.
        quietGroups.set(topic, setTimeout(() => { quietGroups.delete(topic); markTopic(client, topic); }, GROUP_QUIET_MS));
      });
      // A new message has already moved its row in the Messages list (lib/conversationEvents).
      if (topics.includes('chats') && !isRoomEcho(topics, { newMessagesOnly: true }) && !inboxRefresh) inboxRefresh = setTimeout(() => {
        inboxRefresh = undefined;
        markTopic(client, 'chats');
      }, 500);
      emitSyncTopics(topics);
    };
    // A reconnect may have missed signals: Household, Messages and Notifications are marked.
    const connected = () => {
      if (connectedBefore.current) {
        mark(client, ['homes']);
        // The list first, as for the `homes` topic: the primary read derives from it.
        mark(client, queryKeys.placeMyHomes());
        mark(client, queryKeys.placePrimaryHome());
        mark(client, queryKeys.placeMyClaims());
        markTopic(client, 'chats');
        void client.invalidateQueries({ queryKey: ['chat'],
          refetchType: navigator.onLine && document.visibilityState === 'visible' ? 'active' : 'none' });
        mark(client, queryKeys.notifications());
        emitSyncTopics([RECONNECTED]);
      }
      connectedBefore.current = true;
    };
    if (socket.connected) connected();
    socket.on('sync:changed', changed);
    // Account-scoped and emitted only when notification preferences change.
    // Ordinary message/read events must not refetch every open mute control.
    const preferencesChanged = () => refreshChatPreferences(client);
    socket.on('chat:preferences_changed', preferencesChanged);
    socket.on('connect', connected);
    return () => { if (inboxRefresh) clearTimeout(inboxRefresh); quietGroups.forEach((timer) => clearTimeout(timer)); socket.off('sync:changed', changed);
      socket.off('chat:preferences_changed', preferencesChanged); socket.off('connect', connected); };
  }, [socket, client]);

  useEffect(() => {
    let hiddenAt: number | null = null;
    const visibility = () => {
      if (document.visibilityState === 'hidden') { hiddenAt = Date.now(); return; }
      refreshChatPreferences(client);
      if (hiddenAt !== null && Date.now() - hiddenAt >= AWAY_MS) {
        void client.invalidateQueries();
        emitSyncTopics([EVERYTHING]);
      }
      hiddenAt = null;
    };
    document.addEventListener('visibilitychange', visibility);
    const online = () => refreshChatPreferences(client);
    window.addEventListener('online', online);
    return () => { document.removeEventListener('visibilitychange', visibility); window.removeEventListener('online', online); };
  }, [client]);
}
