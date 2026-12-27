'use client';

import { MomentAvatar, inboxMomentLabel } from '@/components/moments/MomentLinks';

import { useEffect, useState, useCallback, useId, useMemo, useRef, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { useRouter } from 'next/navigation';
import dynamic from 'next/dynamic';
import { useQuery } from '@tanstack/react-query';
import { useVirtualizer } from '@tanstack/react-virtual';
import Image from 'next/image';
import * as api from '@pantopus/api';
import { formatTimeAgo, getInitials } from '@pantopus/ui-utils';
import { BellOff, MessageCircle, Search, Home, Users, Wrench, ShoppingCart, Sparkles } from 'lucide-react';
import PageHeader from '@/components/PageHeader';
import SearchInput from '@/components/SearchInput';
import { ChatSearchResults } from '@/components/chat/ChatSearch';
import { useSocketConnected } from '@/hooks/useSocket';
import { connectionsQuery } from '@/lib/connections';
import { matchesTyped, searchFailedText } from '@/lib/searchText';
import { shareBusinessInvite } from '@/lib/businessInvite';
import type { UnifiedConversationItem, ConversationTopic, User } from '@pantopus/types';
import type { RelationshipUser } from '@pantopus/api/endpoints/relationships';
import { launchFeatures } from '@/lib/featureFlags';
import { chosenUsername, usernameHandle } from '@pantopus/utils';
import { fetchMe } from '@/lib/me';
import { useConversationPages, conversationKey } from '@/lib/conversations';
import { useRetainFirstContent } from '@/lib/inboxFirstContent';
import { releaseShellReads } from '@/lib/shellReads';
import { useOnlineStatus } from '@/components/map/OfflineIndicator';
import { navigateChatPath, useChatOfflineShell } from '@/hooks/useChatOfflineShell';
import { useHydrated } from '@/hooks/useHydrated';
import { useGroupChats } from '@/lib/takenCareOf';
import GuidanceScreen from '@/components/guidance/GuidanceScreen';

// Starting a group chat; not in the list's own scripts.
const NewGroupDialog = dynamic(() => import('@/components/chat/group/NewGroupDialog'), { ssr: false });

type NewChatPerson = { id: string; name: string; handle: string; avatar?: string | null };

// A made-up username (user_…) is never shown as a name or a handle.
function searchedPerson(user: User): NewChatPerson {
  return {
    id: String(user?.id || ''),
    name: user.name || user.firstName || chosenUsername(user.username) || 'Pantopus member',
    handle: usernameHandle(user?.username) || '',
    avatar: user?.profilePicture || user?.profile_picture_url,
  };
}

// Named as on the Connections page.
function connectionNames(user: RelationshipUser): string[] {
  const fullName = user.first_name && user.last_name ? `${user.first_name} ${user.last_name}` : '';
  return [user.name || '', fullName, chosenUsername(user.username) || ''].filter(Boolean);
}

function connectedPerson(user: RelationshipUser): NewChatPerson {
  return {
    id: String(user.id),
    name: connectionNames(user)[0] || 'Pantopus member',
    handle: usernameHandle(user.username) || '',
    avatar: user.profile_picture_url,
  };
}

function NewChatSection({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section>
      <h3 className="px-3 pt-2.5 pb-1 text-xs font-semibold text-app-muted uppercase tracking-wider">{title}</h3>
      <div className="divide-y divide-app">{children}</div>
    </section>
  );
}

function NewChatPersonRow({ person, starting, onStart }: {
  person: NewChatPerson;
  starting: boolean;
  onStart: (userId: string) => void;
}) {
  const initials = person.name
    .split(' ')
    .map((w) => w[0])
    .filter(Boolean)
    .slice(0, 2)
    .join('')
    .toUpperCase();

  return (
    <button
      onClick={() => onStart(person.id)}
      disabled={starting}
      className="w-full px-3 py-2.5 text-left hover-bg-app transition disabled:opacity-70"
    >
      <div className="flex items-center justify-between gap-3">
        <div className="flex items-center gap-3 min-w-0">
          {person.avatar ? (
            <Image src={person.avatar} alt={person.name} width={36} height={36} sizes="36px" quality={75} className="w-9 h-9 rounded-full object-cover bg-surface-muted" />
          ) : (
            <div className="w-9 h-9 rounded-full bg-primary-600 text-white flex items-center justify-center text-xs font-semibold">
              {initials || 'U'}
            </div>
          )}
          <div className="min-w-0">
            <div className="text-sm font-medium text-app truncate">{person.name}</div>
            <div className="text-xs text-app-muted truncate">{person.handle}</div>
          </div>
        </div>
        <span className="text-xs font-medium text-primary-600">
          {starting ? 'Opening…' : 'Chat'}
        </span>
      </div>
    </button>
  );
}

export default function ChatListPage() {
  useChatOfflineShell();
  const { isOnline } = useOnlineStatus();
  const router = useRouter();
  const [currentUserId, setCurrentUserId] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [inboxSearch, setInboxSearch] = useState('');
  useEffect(() => {
    const timer = setTimeout(() => setInboxSearch(search.trim()), search.trim() ? 300 : 0);
    return () => clearTimeout(timer);
  }, [search]);
  /** How many messages the search found; null until its answer is in. */
  const [messageMatches, setMessageMatches] = useState<number | null>(null);
  const [newChatOpen, setNewChatOpen] = useState(false);
  const [newGroupOpen, setNewGroupOpen] = useState(false);
  const groupChats = useGroupChats();
  const newChatTitleId = useId();
  const [newChatQuery, setNewChatQuery] = useState('');
  const [newChatResults, setNewChatResults] = useState<User[]>([]);
  const [newChatBusinesses, setNewChatBusinesses] = useState<NewChatPerson[]>([]);
  const [newChatSearching, setNewChatSearching] = useState(false);
  const [newChatError, setNewChatError] = useState<string | null>(null);
  const [newChatSearchFailed, setNewChatSearchFailed] = useState<string | null>(null);
  const [newChatAttempt, setNewChatAttempt] = useState(0);
  const [startingChatUserId, setStartingChatUserId] = useState<string | null>(null);
  const connected = useSocketConnected();

  // ── Conversations via useQuery ─────────────────────────────
  const pages = useConversationPages(inboxSearch);
  useRetainFirstContent();
  const conversationsQuery = pages.query;
  // The last list stays on screen, dimmed, until the one for the new words is here.
  const [lastConversations, setLastConversations] = useState<UnifiedConversationItem[] | null>(null);
  useEffect(() => { if (conversationsQuery.data) setLastConversations(pages.conversations); }, [conversationsQuery.data, pages.conversations]);
  const conversations = conversationsQuery.isPending && lastConversations ? lastConversations : pages.conversations;
  const waiting = search.trim() !== inboxSearch || conversationsQuery.isPending;
  const totalUnread = Number(conversationsQuery.data?.totalUnread || 0);
  const offlineUnavailable = !isOnline && pages.restored && !conversationsQuery.data;
  const loading = !offlineUnavailable && conversationsQuery.isPending && !lastConversations;
  // A failed first read has no list to describe: no count, no empty-inbox card.
  const listFailed = offlineUnavailable || conversationsQuery.isError && !conversationsQuery.data;
  const error = offlineUnavailable ? 'No saved inbox is available on this browser. Reconnect to load Messages.' : conversationsQuery.error
    ? (conversationsQuery.error instanceof Error ? conversationsQuery.error.message : 'Failed to load conversations')
    : null;
  // On a cold load the app shell's own reads wait until the frame showing the
  // rows (or the empty or error state) has painted, or until this page closes.
  useEffect(() => {
    if (loading) return;
    let timer: number | undefined;
    const frame = requestAnimationFrame(() => { timer = window.setTimeout(releaseShellReads, 0); });
    return () => { cancelAnimationFrame(frame); window.clearTimeout(timer); };
  }, [loading]);
  useEffect(() => releaseShellReads, []);

  // "Start new chat" lists your connections, as the iOS and Android pickers do. Search finds only
  // neighbor profiles, so a connection without one couldn't be reached from here.
  const connections = useQuery({ ...connectionsQuery(), enabled: newChatOpen || inboxSearch.length >= 2 });

  const newChatConnections = useMemo<NewChatPerson[]>(() => (connections.data || [])
    .map((rel) => rel.other_user)
    .filter((user): user is RelationshipUser => Boolean(user?.id))
    .filter((user) => matchesTyped(newChatQuery, ...connectionNames(user)))
    .map(connectedPerson), [connections.data, newChatQuery]);

  const newChatPeople = useMemo<NewChatPerson[]>(() => {
    const listed = new Set(newChatConnections.map((person) => person.id));
    return newChatResults.map(searchedPerson).filter((person) => person.id && !listed.has(person.id));
  }, [newChatResults, newChatConnections]);

  // Somebody you're connected to and haven't written to has no chat to find: they stand under the results.
  const unwritten = useMemo<NewChatPerson[]>(() => {
    if (inboxSearch.length < 2 || conversationsQuery.isPending) return [];
    const listed = new Set(pages.conversations.map((conv) => (conv._type === 'conversation' ? conv.other_participant_id : null)));
    return (connections.data || []).map((rel) => rel.other_user)
      .filter((user): user is RelationshipUser => Boolean(user?.id) && !listed.has(String(user?.id)))
      .filter((user) => matchesTyped(inboxSearch, ...connectionNames(user)))
      .slice(0, 5).map(connectedPerson);
  }, [inboxSearch, connections.data, pages.conversations, conversationsQuery.isPending]);

  // Shim for imperative refetch calls (fallback polling, reload after new message from unknown room)
  const load = useCallback(async () => {
    await conversationsQuery.refetch({ cancelRefetch: false });
  }, [conversationsQuery]);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const me = await fetchMe();
        if (!cancelled) setCurrentUserId(String(me?.id || ''));
      } catch {}
    })();
    return () => { cancelled = true; };
  }, []);

  // Opening a first conversation loads and runs the conversation views' code.
  // Do that once the inbox has settled and is idle, so a tap only has to render.
  useEffect(() => {
    const warm = () => {
      void import('@/components/chat/ConversationView').catch(() => {});
      void import('@/components/chat/ChatRoomView').catch(() => {});
    };
    let idle: number | undefined;
    const timer = window.setTimeout(() => {
      if (typeof window.requestIdleCallback === 'function') idle = window.requestIdleCallback(warm, { timeout: 3000 });
      else warm();
    }, 1000);
    return () => { window.clearTimeout(timer); if (idle !== undefined) window.cancelIdleCallback(idle); };
  }, []);

  useEffect(() => {
    if (connected) return;
    const timer = setInterval(() => {
      if (navigator.onLine && document.visibilityState === 'visible') void load();
    }, 15000);
    return () => clearInterval(timer);
  }, [connected, load]);

  // Escape closes "Start new chat", as its close button does.
  useEffect(() => {
    if (!newChatOpen) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setNewChatOpen(false); };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [newChatOpen]);

  useEffect(() => {
    if (!newChatOpen) return;
    const q = newChatQuery.trim().replace(/^@+/, '');
    setNewChatError(null);
    setNewChatSearchFailed(null);
    if (q.length < 2) {
      setNewChatResults([]);
      setNewChatBusinesses([]);
      setNewChatSearching(false);
      return;
    }

    setNewChatSearching(true);
    let cancelled = false;
    const timer = setTimeout(async () => {
      try {
        // Businesses beside the people; without their answer the people still show.
        const [resp, places] = await Promise.all([
          api.users.searchUsers(q, { type: 'people', limit: 8 }),
          api.businesses.discoverBusinesses({ q, limit: 5 }).catch(() => null),
        ]);
        if (!cancelled) {
          setNewChatResults(resp?.users || []);
          setNewChatBusinesses((places?.businesses || []).map((b) => ({
            id: b.id, name: b.name || b.username, handle: [b.city, b.state].filter(Boolean).join(', ') || 'Business', avatar: b.profile_picture_url,
          })));
        }
      } catch (e: unknown) {
        if (!cancelled) { setNewChatResults([]); setNewChatBusinesses([]); setNewChatSearchFailed(searchFailedText(e)); }
      } finally {
        if (!cancelled) setNewChatSearching(false);
      }
    }, 250);

    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [newChatOpen, newChatQuery, newChatAttempt]);

  const getLastMessagePreview = (conv: UnifiedConversationItem) => {
    if (conv.last_message_moment) return inboxMomentLabel(conv.last_message_moment);
    const raw = conv?.last_message_preview ?? '';
    if (/^\[[^\]]*attachment\]$/i.test(String(raw).trim())) return 'Media';
    return raw;
  };

  const handleConversationPress = (conv: UnifiedConversationItem) => {
    if (conv._type === 'room') {
      navigateChatPath(`/app/chat/${conv.id}`, router.push);
    } else {
      navigateChatPath(`/app/chat/conversation/${conv.other_participant_id}`, router.push);
    }
  };

  const openNewChat = () => {
    setNewChatOpen(true);
    setNewChatQuery('');
    setNewChatResults([]);
    setNewChatBusinesses([]);
    setNewChatSearching(false);
    setNewChatError(null);
    setNewChatSearchFailed(null);
    setStartingChatUserId(null);
  };
  // `?new=message` or `?new=group` (a search for "new message", "group chat"): it opens with the page, once.
  useEffect(() => {
    const asked = new URLSearchParams(window.location.search).get('new');
    if (asked !== 'message' && (asked !== 'group' || !groupChats.on)) return;
    window.history.replaceState(window.history.state, '', window.location.pathname);
    if (asked === 'group') setNewGroupOpen(true); else openNewChat();
  }, [groupChats.on]);

  const startDirectChat = async (userId: string) => {
    if (!userId) return;
    try {
      setStartingChatUserId(userId);
      await api.chat.createDirectChat(userId);
      setNewChatOpen(false);
      router.push(`/app/chat/conversation/${userId}`);
    } catch (e: unknown) {
      setNewChatError(e instanceof Error ? e.message : 'Unable to start chat');
    } finally {
      setStartingChatUserId(null);
    }
  };

  // The server filters authorized names and all topics before pagination.
  const filteredConversations = conversations;

  // ── Virtualize conversation list ──────────────────────────
  // The first rows render in the same commit as the list. Until the list can be
  // measured, its height is taken as its max height (below), and a row without
  // topics is 73 px with its border, so measuring rows rarely renders them again.
  const listScrollRef = useRef<HTMLDivElement>(null);
  // The server's HTML (first content) and its hydration lay out the same rows for
  // a typical window; the list measures the real one once hydrated.
  const hydrated = useHydrated();
  const virtualizer = useVirtualizer({
    count: filteredConversations.length,
    getScrollElement: () => listScrollRef.current,
    getItemKey: (index) => conversationKey(filteredConversations[index]),
    estimateSize: () => 73,
    initialRect: { width: 0, height: hydrated ? Math.max(0, window.innerHeight - 280) : 640 },
    overscan: 8,
  });

  // The initials are white, so each fill is the 700 step: white reads 5.0:1 or more on all eight (the 500
  // steps read 2.2 to 4.5:1).
  const colors = [
    'bg-blue-700', 'bg-emerald-700', 'bg-violet-700', 'bg-amber-700',
    'bg-rose-700', 'bg-cyan-700', 'bg-indigo-700', 'bg-teal-700',
  ];
  const getColor = (name: string) => {
    const idx = name.split('').reduce((acc: number, c: string) => acc + c.charCodeAt(0), 0) % colors.length;
    return colors[idx];
  };

  return (
    <div className="min-h-[calc(100vh-64px)]">
      {/* Messages has loaded: its guidance card ("You're connected") may show. */}
      {!loading ? <GuidanceScreen name="messages" /> : null}
      <div className="max-w-3xl mx-auto px-4 sm:px-6 lg:px-8 pt-6">
        <PageHeader
          title="Messages"
          // No count until the list has loaded: it read "0 conversations" while loading.
          subtitle={loading || listFailed ? undefined : totalUnread > 0 ? `${totalUnread} unread` : `${conversationsQuery.data?.total ?? conversations.length} ${(conversationsQuery.data?.total ?? conversations.length) === 1 ? 'conversation' : 'conversations'}`}
          ctaLabel="New message"
          ctaOnClick={openNewChat}
        >
          <div className="flex items-center gap-2">
            <SearchInput
              value={search}
              onChange={setSearch}
              placeholder="Search conversations or messages…"
              className="max-w-sm flex-1"
            />
            <button
              onClick={load}
              className="px-3 py-2 rounded-lg border border-app text-sm text-app hover-bg-app transition"
            >
              Refresh
            </button>
          </div>
        </PageHeader>
      </div>

      <div className="max-w-3xl mx-auto px-4 sm:px-6 lg:px-8 pb-6">
        {search.trim() && <div className="mb-4"><ChatSearchResults query={search} target={{ currentUserId }} onAnswer={setMessageMatches} /></div>}
        {error && (
          <div className="mb-4 rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-700">
            {error}
            <button onClick={load} className="ml-2 underline font-medium">Try again</button>
          </div>
        )}

        {loading ? (
          <div className="space-y-3">
            {[1, 2, 3].map(i => (
              <div key={i} className="bg-surface rounded-xl border border-app p-4 animate-pulse">
                <div className="flex items-center gap-3">
                  <div className="w-12 h-12 rounded-full bg-surface-muted" />
                  <div className="flex-1">
                    <div className="h-4 bg-surface-muted rounded w-1/3 mb-2" />
                    <div className="h-3 bg-surface-muted rounded w-2/3" />
                  </div>
                </div>
              </div>
            ))}
          </div>
        ) : listFailed ? null : conversations.length === 0 && waiting ? (
          // While the messages are still being looked for, their own box above says so.
          search.trim() && messageMatches === null ? null : <p role="status" className="py-10 text-center text-sm text-app-text-secondary">Searching…</p>
        ) : conversations.length === 0 && !inboxSearch ? (
          <>
          {/* Before a first conversation the assistant is still reachable here. */}
          <div className="bg-surface rounded-xl border border-app shadow-sm overflow-hidden">
            <AIAssistantEntry onOpen={() => router.push('/app/chat/ai-assistant')} />
          </div>
          <div className="bg-surface rounded-2xl border border-app shadow-sm p-10 text-center mt-4">
            <div className="mb-3 flex justify-center"><MessageCircle className="w-10 h-10 text-app-muted" /></div>
            <div className="text-app font-semibold text-lg">No messages yet</div>
            <div className="text-sm text-app-text-secondary mt-1">
              {launchFeatures.marketplace
                ? 'Messages will appear here when you chat about tasks, listings, or anything else.'
                : 'Messages will appear here when you chat about tasks or anything else.'}
            </div>
          </div>
          </>
        ) : filteredConversations.length === 0 && messageMatches !== 0 ? null // The messages found, or still being looked for, stand above.
        : filteredConversations.length === 0 ? unwritten.length > 0 ? null : (
          <div className="bg-surface rounded-2xl border border-app shadow-sm p-10 text-center mt-4">
            <div className="mb-3 flex justify-center"><Search className="w-8 h-8 text-app-muted" /></div>
            <div className="text-app font-semibold text-lg">No matches</div>
            <div className="text-sm text-app-text-secondary mt-1">No conversations or messages match &ldquo;{search}&rdquo;. Try a name or another word.</div>
          </div>
        ) : (
          <div className="kept-results bg-surface rounded-xl border border-app shadow-sm overflow-hidden" aria-busy={waiting}>
            {/* Pinned AI Assistant entry (outside the virtualized list) */}
            <AIAssistantEntry onOpen={() => router.push('/app/chat/ai-assistant')} />

            {/* Virtualized conversation list */}
            <div
              ref={listScrollRef}
              aria-label="Conversations"
              tabIndex={0}
              className="overflow-y-auto"
              style={{ maxHeight: 'calc(100vh - 280px)' }}
            >
              <div
                style={{
                  height: `${virtualizer.getTotalSize()}px`,
                  width: '100%',
                  position: 'relative',
                }}
              >
                {virtualizer.getVirtualItems().map((virtualRow) => {
                  const conv = filteredConversations[virtualRow.index];
                  const isRoom = conv._type === 'room';
                  const isHome = conv._type === 'room' && conv.room_type === 'home';

                  // Name + avatar
                  const title = isRoom
                    ? (conv.room_name || (isHome ? 'Home Chat' : 'Group Chat'))
                    : (conv.other_participant_name || chosenUsername(conv.other_participant_username) || 'Chat');
                  const avatarUrl = !isRoom ? conv.other_participant_avatar : null;
                  const preview = getLastMessagePreview(conv) || '';
                  // "5m ago" follows the clock: shown once hydrated (hooks/useHydrated.ts).
                  const timeStr = hydrated && conv.last_message_at ? formatTimeAgo(conv.last_message_at, 'full') : '';
                  const unread = conv.total_unread || 0;
                  // messageCount removed — per-room count queries were an N+1 bottleneck
                  // Launch cut #3 (Marketplace): listing topic chips are not shown.
                  const topics: ConversationTopic[] = (conv.topics || []).filter((t: ConversationTopic) => launchFeatures.marketplace || t.topic_type !== 'listing');
                  const initials = getInitials(title);

                  return (
                    <div
                      key={isRoom ? conv.id : conv.other_participant_id}
                      data-index={virtualRow.index}
                      ref={virtualizer.measureElement}
                      style={{
                        position: 'absolute',
                        top: 0,
                        left: 0,
                        width: '100%',
                        transform: `translateY(${virtualRow.start}px)`,
                      }}
                    >
                      <div
                        onClick={() => handleConversationPress(conv)}
                        className={`w-full text-left px-4 py-3 hover-bg-app transition-colors border-b border-app ${unread > 0 ? 'bg-blue-50/40' : ''}`}
                      >
                        <div className="flex items-start gap-3">
                          {/* Avatar */}
                          <MomentAvatar id={isRoom ? null : conv.other_participant_id} name={title}>{isRoom ? (
                            <div className={`w-12 h-12 rounded-full flex items-center justify-center text-lg flex-shrink-0 ${isHome ? 'bg-amber-100' : 'bg-emerald-100'}`}>
                              {isHome ? <Home className="w-5 h-5 text-amber-600" /> : <Users className="w-5 h-5 text-emerald-600" />}
                            </div>
                          ) : avatarUrl ? (
                            <Image src={avatarUrl} alt={title} width={48} height={48} sizes="48px" quality={75} className="w-12 h-12 rounded-full object-cover flex-shrink-0 bg-surface-muted" />
                          ) : (
                            <div className={`w-12 h-12 rounded-full ${getColor(title)} text-white flex items-center justify-center text-sm font-bold flex-shrink-0`}>
                              {initials}
                            </div>
                          )}</MomentAvatar>

                          <div className="min-w-0 flex-1">
                            {/* Name + time */}
                            <div className="flex items-center justify-between gap-2">
                              <button className={`truncate text-left ${unread > 0 ? 'font-bold text-app' : 'font-semibold text-app'}`} onClick={event => { event.stopPropagation(); handleConversationPress(conv); }}>{title}</button>
                              <div className={`text-xs flex-shrink-0 ${unread > 0 ? 'text-primary-600 font-semibold' : 'text-app-muted'}`}>
                                {timeStr}
                              </div>
                            </div>

                            {/* Preview + message count + unread badge */}
                            <div className="flex items-center justify-between gap-2 mt-0.5">
                              <div className={`text-sm truncate ${unread > 0 ? 'text-app-text-strong font-medium' : 'text-app-text-secondary'}`}>
                                {preview || 'No messages yet'}
                              </div>
                              <div className="flex items-center gap-1.5 flex-shrink-0">
                                {conv.notifications_enabled === false && <BellOff className="w-3.5 h-3.5 text-app-muted" role="img" aria-label="Muted" />}
                                {unread > 0 && (
                                  <div className="min-w-[22px] h-[22px] px-1.5 rounded-full bg-primary-600 text-white text-xs font-bold flex items-center justify-center">
                                    {unread > 99 ? '99+' : unread}
                                  </div>
                                )}
                              </div>
                            </div>

                            {/* Topic chips */}
                            {topics.length > 0 && (
                              <div className="flex items-center gap-1.5 mt-1.5 overflow-hidden">
                                {topics.slice(0, 2).map((topic: ConversationTopic) => (
                                  <span
                                    key={topic.id}
                                    className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-surface-muted text-[11px] text-app-text-secondary max-w-[140px] truncate"
                                  >
                                    {topic.topic_type === 'task' ? <Wrench className="w-3 h-3" /> : <ShoppingCart className="w-3 h-3" />}
                                    <span className="truncate">{topic.title}</span>
                                  </span>
                                ))}
                                {topics.length > 2 && (
                                  <span className="inline-flex items-center px-2 py-0.5 rounded-full bg-surface-muted text-[11px] text-app-text-secondary">
                                    +{topics.length - 2}
                                  </span>
                                )}
                              </div>
                            )}
                          </div>
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          </div>
        )}
        {!loading && !listFailed && unwritten.length > 0 && (
          <div className="mt-4 overflow-hidden rounded-xl border border-app bg-surface">
            <NewChatSection title="You're connected to">
              {unwritten.map((person) => (
                <NewChatPersonRow key={person.id} person={person} starting={startingChatUserId === person.id} onStart={startDirectChat} />
              ))}
            </NewChatSection>
          </div>
        )}
        {!loading && pages.moreError && <p role="alert" className="mt-3 text-sm text-red-600">{pages.moreError}</p>}
        {!loading && !waiting && pages.hasMore && <button className="mt-3 w-full rounded-lg border border-app px-3 py-2 text-sm text-app hover-bg-app disabled:opacity-50"
          disabled={pages.loadingMore} onClick={() => void pages.loadMore()}>{pages.loadingMore ? 'Loading conversations…' : 'Load more conversations'}</button>}
      </div>

      {newGroupOpen && (
        <NewGroupDialog onClose={() => setNewGroupOpen(false)} onBack={() => { setNewGroupOpen(false); openNewChat(); }}
          onStarted={(roomId) => { setNewGroupOpen(false); navigateChatPath(`/app/chat/${roomId}`, router.push); }} />
      )}

      {/* On document.body: AppShell's <main> is its own stacking context, so from inside it this dialog's backdrop
          could not cover the header and sidebar, which stayed clickable behind it. */}
      {newChatOpen && typeof document !== 'undefined' && createPortal(
        <div className="fixed inset-0 z-[1000] bg-black/40 flex items-start justify-center p-4 sm:p-6">
          <div
            className="w-full max-w-lg rounded-2xl border border-app bg-surface shadow-2xl mt-8"
            role="dialog"
            aria-modal="true"
            aria-labelledby={newChatTitleId}
          >
            <div className="flex items-center justify-between px-4 py-3 border-b border-app">
              <div>
                <h2 id={newChatTitleId} className="text-base font-semibold text-app">Start new chat</h2>
                <p className="text-xs text-app-muted">Search people and businesses by name</p>
              </div>
              <button
                onClick={() => setNewChatOpen(false)}
                className="p-1.5 rounded-lg hover-bg-app text-app-muted hover:text-app"
                aria-label="Close"
              >
                <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
                </svg>
              </button>
            </div>

            <div className="p-4">
              <SearchInput
                value={newChatQuery}
                onChange={(value) => {
                  setNewChatQuery(value.slice(0, 100));
                  // "Searching…" from the first keystroke, so "No one by that name." only follows an answer.
                  setNewChatError(null);
                  setNewChatSearchFailed(null);
                  setNewChatSearching(value.trim().replace(/^@+/, '').length >= 2);
                }}
                onEnter={() => {
                  const first = newChatConnections[0] ?? (newChatSearching ? undefined : newChatPeople[0] ?? newChatBusinesses[0]);
                  if (newChatQuery.trim() && first && !startingChatUserId) void startDirectChat(first.id);
                }}
                placeholder="Name or username…"
              />

              {newChatError && (
                <div className="mt-3 rounded-lg border border-red-300 bg-red-50 px-3 py-2 text-sm text-red-700">
                  {newChatError}
                </div>
              )}

              {newChatSearchFailed && (
                <div role="alert" className="mt-3 rounded-lg border border-red-300 bg-red-50 px-3 py-2 text-sm text-red-700">
                  {newChatSearchFailed}
                  <button type="button" onClick={() => setNewChatAttempt((n) => n + 1)} className="ml-2 underline font-medium">Try again</button>
                </div>
              )}

              {groupChats.on && (
                <button type="button" onClick={() => { setNewChatOpen(false); setNewGroupOpen(true); }}
                  className="mt-3 flex min-h-14 w-full items-center gap-3 rounded-xl border border-app px-3 text-left hover-bg-app transition">
                  <span className="flex h-9 w-9 items-center justify-center rounded-full bg-emerald-100"><Users className="h-5 w-5 text-emerald-700" aria-hidden /></span>
                  <span className="min-w-0">
                    <span className="block text-sm font-medium text-app">New group</span>
                    <span className="block text-xs text-app-muted">Chat with several people at once</span>
                  </span>
                </button>
              )}

              <div className="mt-3 max-h-80 overflow-auto rounded-xl border border-app divide-y divide-app">
                {connections.isError && !connections.data && (
                  <div role="alert" className="p-4 text-sm text-app-muted">
                    Your connections didn&rsquo;t load.{' '}
                    <button type="button" onClick={() => void connections.refetch()} className="font-semibold underline">Try again</button>
                  </div>
                )}
                {newChatConnections.length > 0 && (
                  <NewChatSection title="Connections">
                    {newChatConnections.map((person) => (
                      <NewChatPersonRow
                        key={person.id}
                        person={person}
                        starting={startingChatUserId === person.id}
                        onStart={startDirectChat}
                      />
                    ))}
                  </NewChatSection>
                )}
                {!newChatQuery.trim() ? (
                  newChatConnections.length === 0 && (
                    <div className="p-4 text-sm text-app-muted">Start typing to find people.</div>
                  )
                ) : newChatQuery.trim().replace(/^@+/, '').length < 2 ? (
                  <div className="p-4 text-sm text-app-muted">Enter at least 2 characters to search.</div>
                ) : newChatPeople.length > 0 || (newChatBusinesses.length > 0 && !newChatSearching) ? (
                  <>
                    {([['People', newChatPeople], ['Businesses', newChatBusinesses]] as const).map(([title, list]) => list.length > 0 && (
                      <NewChatSection key={title} title={title}>
                        {list.map((person) => (
                          <NewChatPersonRow
                            key={person.id}
                            person={person}
                            starting={startingChatUserId === person.id}
                            onStart={startDirectChat}
                          />
                        ))}
                      </NewChatSection>
                    ))}
                  </>
                ) : newChatSearching ? (
                  <div className="p-4 text-sm text-app-muted">Searching…</div>
                ) : !newChatError && !newChatSearchFailed && newChatConnections.length === 0 ? (
                  <div className="p-4 text-sm text-app-muted">
                    <p>No one by that name. Check the spelling, or try their username.</p>
                    <button type="button" onClick={() => void shareBusinessInvite(newChatQuery)} data-testid="new-chat-invite-business"
                      className="mt-2 font-semibold text-violet-700 hover:underline dark:text-violet-300">
                      Is it a business? Invite them
                    </button>
                  </div>
                ) : null}
              </div>
            </div>
          </div>
        </div>,
        document.body,
      )}
    </div>
  );
}

/** The pinned Pantopus Assistant row: on top of the list, and alone when there are no conversations yet. */
function AIAssistantEntry({ onOpen }: { onOpen: () => void }) {
  return (
    <button
      onClick={onOpen}
      className="w-full text-left px-4 py-3 hover:bg-violet-50/60 transition-colors bg-gradient-to-r from-violet-50/40 dark:from-violet-950/40 to-transparent border-b border-app"
    >
      <div className="flex items-center gap-3">
        <div className="w-12 h-12 rounded-full bg-gradient-to-br from-violet-500 to-indigo-600 flex items-center justify-center flex-shrink-0 shadow-sm">
          <Sparkles className="w-5 h-5 text-white" />
        </div>
        <div className="flex-1 min-w-0">
          <div className="flex items-center gap-2">
            <span className="font-semibold text-sm text-app">Pantopus Assistant</span>
            <span className="px-1.5 py-0.5 rounded-full bg-violet-100 text-violet-700 text-[10px] font-semibold uppercase tracking-wide">AI</span>
          </div>
          {/* Launch cuts #3/#4: the copy names only drafts still offered. */}
          <p className="text-xs text-app-text-secondary truncate mt-0.5">{launchFeatures.openGigs && launchFeatures.marketplace ? 'Draft gigs, listings, posts & more with AI' : `Draft ${[launchFeatures.openGigs && 'gigs', launchFeatures.marketplace && 'listings', 'posts'].filter(Boolean).join(', ')} & more with AI`}</p>
        </div>
      </div>
    </button>
  );
}
