'use client';

import Image from 'next/image';
import Link from 'next/link';
import { useEffect, useState, useCallback, useId, useMemo, useRef } from 'react';
import { createPortal } from 'react-dom';
import { useRouter } from 'next/navigation';
import { useMutation, useQuery } from '@tanstack/react-query';
import * as api from '@pantopus/api';
import { getInitials } from '@pantopus/ui-utils';
import type { ConversationTopic } from '@pantopus/types';
import UserAvatarLink from '@/components/user/UserAvatarLink';
import { useChatMessages, CONVERSATION_NOT_READY, chatPersonAvatar, chatPersonHandle, chatPersonHref, chatPersonName } from '../../hooks/useChatMessages';
import ChatMessageList from './ChatMessageList';
import ChatSearch from './ChatSearch';
import ChatNotificationPreference from './ChatNotificationPreference';
import ChatInput from './ChatInput';
import GigPickerModal from './GigPickerModal';
import ListingPickerModal from './ListingPickerModal';
import ImageLightbox from './ImageLightbox';
import ListingShareAddressButton from './ListingShareAddressButton';
import PersonMoney from './PersonMoney';
import ReportModal from '../ui/ReportModal';
import ErrorState from '@/components/ui/ErrorState';
import { confirmStore } from '../ui/confirm-store';
import { toast } from '../ui/toast-store';
import { launchFeatures } from '@/lib/featureFlags';
import { usernameHandle } from '@pantopus/utils';
import { fetchMe, peekMe } from '@/lib/me';
import { navigateChatPath } from '@/hooks/useChatOfflineShell';
import { readCachedChatAccountId, type ChatDraftCommit } from './chatStorage';
import { queryKeys } from '@/lib/query-keys';
import { NavIcons } from '@/lib/icons';
import { useCardArrivals } from '@/lib/mailbox-queries';
import { cardEntry, useOpenCards } from '@/components/mailbox/cards/cardDoors';
import { sendOneBackPath } from '@/components/mailbox/cards/sendOneBack';

// ============================================================
// UNIFIED CONVERSATION VIEW (Person-Based)
// Thin wrapper: topic system, drawer, header
// ============================================================

export default function ConversationView({
  otherUserId,
  initialTopicId,
  returnTo = '/app/chat',
  initialMessageId,
  initialText,
  initialMoney = null,
}: {
  otherUserId: string;
  initialTopicId?: string;
  returnTo?: string;
  initialMessageId?: string;
  /** Words for an empty composer, unsent (`?start=`). */
  initialText?: string;
  /** The money sheet to open once (`?money=`, from Pay & Wallet). */
  initialMoney?: 'pay' | 'request' | null;
}) {
  const router = useRouter();

  // ── Conversation-specific state ───────────────────────
  // This session's profile is usually loaded already (the shell shows it):
  // start with it so the saved conversation is read on the first render.
  const [currentUserId, setCurrentUserId] = useState<string | null>(() => (api.getAuthToken() ? peekMe()?.id ?? null : null));
  const [selectedTopicId, setSelectedTopicId] = useState<string | null>(initialTopicId || null);
  const [showDrawer, setShowDrawer] = useState(false);
  const drawerTitleId = useId();
  const selectTopic = (topicId: string | null) => {
    if (initialMessageId) {
      const query = topicId ? `?topic=${encodeURIComponent(topicId)}` : '';
      router.replace(`/app/chat/conversation/${otherUserId}${query}`);
    } else setSelectedTopicId(topicId);
  };

  // Escape closes the Chat details drawer, unless a confirmation (Block) is open over it: Escape dismisses that first.
  useEffect(() => {
    if (!showDrawer) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !confirmStore.getSnapshot()) setShowDrawer(false);
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [showDrawer]);

  // ── Attachment modals ───────────────────────────────────
  const [showGigPicker, setShowGigPicker] = useState(false);
  const [showListingPicker, setShowListingPicker] = useState(false);
  const [lightboxImage, setLightboxImage] = useState<{ url: string; title?: string; roomId?: string; messageId?: string } | null>(null);

  // ── Listing topic owner tracking (for Share Address) ───
  const [listingOwnerMap, setListingOwnerMap] = useState<Record<string, string>>({});

  // ── Shared chat hook ──────────────────────────────────
  const chat = useChatMessages({ otherUserId, topicId: selectedTopicId, currentUserId, initialMessageId });

  // Christmas cards (TABCARD 2c): "Send a Christmas card" in Chat details while cards are open and the send flow
  // could pick this person (the arrivals read is the same check as sending them a card; a business is never picked).
  const openCards = useOpenCards({ enabled: Boolean(currentUserId) });
  const cardPersonId = openCards && currentUserId && otherUserId !== currentUserId ? otherUserId : null;
  const cardArrivals = useCardArrivals(cardPersonId);

  // Safety actions belong to the account and conversation that opened them.
  const safetyScope = useRef(0);
  const activePeer = useRef(otherUserId);
  activePeer.current = otherUserId;
  const pendingBlock = useRef<symbol | null>(null);
  const ownedConfirmation = useRef<ReturnType<typeof confirmStore.getSnapshot>>(null);
  const [blocking, setBlocking] = useState(false);
  const [reportTarget, setReportTarget] = useState<{
    userId: string; generation: number; current: () => boolean;
  } | null>(null);
  const captureSafetyScope = useCallback(() => {
    const generation = safetyScope.current;
    const peer = otherUserId;
    const token = api.getAuthToken();
    const marker = localStorage.getItem(api.AUTH_SESSION_CHANGE_KEY);
    return () => generation === safetyScope.current && peer === activePeer.current
      && token === api.getAuthToken()
      && marker === localStorage.getItem(api.AUTH_SESSION_CHANGE_KEY);
  }, [otherUserId]);

  useEffect(() => {
    const retire = () => {
      safetyScope.current++;
      pendingBlock.current = null;
      if (ownedConfirmation.current && confirmStore.getSnapshot() === ownedConfirmation.current) {
        confirmStore.close(false);
      }
      ownedConfirmation.current = null;
    };
    const changed = (opening = false) => {
      retire();
      setBlocking(false);
      setReportTarget(null);
      setShowDrawer(false);
      // A session change clears the account; opening the view keeps the
      // profile it started with, which the reads below confirm.
      if (!opening) setCurrentUserId(null);
      const current = captureSafetyScope();
      if (api.getAuthToken()) {
        let confirmed = false;
        void readCachedChatAccountId().then((id) => {
          if (current() && !confirmed && id) setCurrentUserId(id);
        }).catch(() => {});
        void fetchMe().then(user => {
          confirmed = true;
          if (current()) setCurrentUserId(user?.id || null);
        }).catch(() => {});
      }
    };
    const storage = (event: StorageEvent) => {
      if (event.key === null || event.key === api.AUTH_SESSION_CHANGE_KEY) changed();
    };
    const unsubscribe = api.onTokenChange(() => changed());
    window.addEventListener('storage', storage);
    changed(true);
    return () => { retire(); unsubscribe(); window.removeEventListener('storage', storage); };
  }, [captureSafetyScope]);

  const handleBlock = async () => {
    if (!currentUserId || currentUserId === otherUserId || pendingBlock.current) return;
    const operation = Symbol('block');
    pendingBlock.current = operation;
    const current = captureSafetyScope();
    const confirmation = confirmStore.open({
      title: 'Block User',
      description: `Block ${chatTitle}? You won't be able to message each other or see each other's posts. You can unblock them in Settings.`,
      confirmLabel: 'Block',
      variant: 'destructive',
    });
    ownedConfirmation.current = confirmStore.getSnapshot();
    const yes = await confirmation;
    if (!current() || pendingBlock.current !== operation) return;
    ownedConfirmation.current = null;
    if (!yes) { pendingBlock.current = null; return; }
    setBlocking(true);
    try {
      await api.blocks.blockUser(otherUserId);
      if (!current() || pendingBlock.current !== operation) return;
      toast.success('User blocked');
      setShowDrawer(false);
      router.push(returnTo);
    } catch (error) {
      if (current()) toast.error(error instanceof Error ? error.message : 'Failed to block user');
    } finally {
      if (current() && pendingBlock.current === operation) {
        pendingBlock.current = null;
        setBlocking(false);
      }
    }
  };

  const handleReport = async (reason: string, details?: string) => {
    const target = reportTarget;
    if (!target?.current()) throw new Error('Session or conversation changed');
    try {
      await api.users.reportUser(target.userId, reason, details);
      if (!target.current()) throw new Error('Session or conversation changed');
      toast.success('Report submitted');
    } catch (error) {
      if (target.current()) toast.error(error instanceof Error ? error.message : 'Failed to report user');
      throw error;
    }
  };

  const otherUser = chat.directChatPeer;

  // ── Topics: kept with the conversation (shown at once when you come back) ──
  const topicsQuery = useQuery({
    queryKey: queryKeys.chatTopics(otherUserId),
    queryFn: async () => ((await api.chat.getConversationTopics(otherUserId)) as { topics?: ConversationTopic[] })?.topics || [],
    enabled: !!otherUserId,
    staleTime: 30_000,
  });
  // Launch cut #3 (Marketplace): listing topics are not shown.
  const topics = useMemo(
    () => (topicsQuery.data ?? []).filter((t) => launchFeatures.marketplace || t.topic_type !== 'listing'),
    [topicsQuery.data],
  );
  const refetchTopics = topicsQuery.refetch;
  const fetchTopics = useCallback(() => { void refetchTopics(); }, [refetchTopics]);

  // ── Fetch listing owner for Share Address button ──────
  const activeListingTopic = useMemo(
    () => topics.find(t => t.id === selectedTopicId && t.topic_type === 'listing'),
    [topics, selectedTopicId],
  );
  const activeListingId = activeListingTopic?.topic_ref_id || null;

  useEffect(() => {
    if (!activeListingId || listingOwnerMap[activeListingId]) return;
    (async () => {
      try {
        const detail = await api.listings.getListing(activeListingId) as { listing?: { user_id?: string } };
        const ownerId = detail?.listing?.user_id;
        if (ownerId) setListingOwnerMap(prev => ({ ...prev, [activeListingId]: ownerId }));
      } catch {}
    })();
  }, [activeListingId, listingOwnerMap]);

  // ── Ownership check ───────────────────────────────────
  const isOwnMessage = useCallback(
    (msg: Record<string, any>) => {
      const senderId = (msg.user_id as string) || (msg.sender_id as string) || ((msg.sender as Record<string, any>)?.id as string);
      return senderId === currentUserId;
    },
    [currentUserId],
  );

  // ── Send and refresh topics ───────────────────────────
  const handleSend = useCallback(
    async (text: string, files?: File[], draft?: ChatDraftCommit) => {
      await chat.sendMessage(text, files, draft);
      fetchTopics();
    },
    [chat, fetchTopics],
  );

  // ── Attachment action handlers ───────────────────────────
  const handleAttachAction = useCallback((action: 'gig' | 'listing') => {
    if (action === 'gig') setShowGigPicker(true);
    else if (action === 'listing') setShowListingPicker(true);
  }, []);

  const gigSendMutation = useMutation({
    mutationFn: async (gig: { id: string; title: string; category: string | null; price: number | null; status: string }) => {
      return chat.sendSharedMessage({
        text: gig.title,
        messageType: 'gig_offer',
        metadata: { gigId: gig.id, title: gig.title, category: gig.category, price: gig.price, status: gig.status },
        topicRequest: { topicType: 'task', topicRefId: gig.id, title: gig.title },
      });
    },
  });

  const handleGigSelected = useCallback((gig: { id: string; title: string; category: string | null; price: number | null; status: string }) => {
    setShowGigPicker(false);
    if (!chat.resolvedRoomId) {
      // Keep a reason already on screen (why the conversation couldn't start).
      chat.setError(chat.error || CONVERSATION_NOT_READY);
      return;
    }
    gigSendMutation.mutate(gig);
  }, [chat, gigSendMutation]);

  const listingSendMutation = useMutation({
    mutationFn: async (listing: { id: string; title: string; category: string | null; price: number | null; condition: string | null; status: string; imageUrl: string | null; isFree: boolean }) => {
      return chat.sendSharedMessage({
        text: listing.title,
        messageType: 'listing_offer',
        metadata: { listingId: listing.id, title: listing.title, category: listing.category, price: listing.price, condition: listing.condition, status: listing.status, imageUrl: listing.imageUrl, isFree: listing.isFree },
        topicRequest: { topicType: 'listing', topicRefId: listing.id, title: listing.title },
      });
    },
  });

  const handleListingSelected = useCallback((listing: { id: string; title: string; category: string | null; price: number | null; condition: string | null; status: string; imageUrl: string | null; isFree: boolean }) => {
    setShowListingPicker(false);
    if (!chat.resolvedRoomId) {
      // Keep a reason already on screen (why the conversation couldn't start).
      chat.setError(chat.error || CONVERSATION_NOT_READY);
      return;
    }
    listingSendMutation.mutate(listing);
  }, [chat, listingSendMutation]);

  const handleImageClick = useCallback((url: string, title?: string, roomId?: string, messageId?: string) => {
    setLightboxImage({ url, title, roomId, messageId });
  }, []);

  const openMessage = useCallback((messageId: string) => {
    router.push(`/app/chat/conversation/${otherUserId}?message=${encodeURIComponent(messageId)}`);
  }, [otherUserId, router]);

  // ── Reaction handler ────────────────────────────────
  const handleReact = useCallback(async (messageId: string, emoji: string) => {
    await chat.reactToMessage(messageId, emoji);
  }, [chat.reactToMessage]);

  // ── Topic divider renderer ────────────────────────────
  const topicMap = useMemo(() => {
    const map = new Map<string, ConversationTopic>();
    topics.forEach(t => map.set(t.id, t));
    return map;
  }, [topics]);

  const renderTopicDivider = useCallback(
    (msg: Record<string, any>, prevMsg: Record<string, any> | null) => {
      if (selectedTopicId) return null; // no dividers when filtering
      const currTopicId = (msg.topic_id as string) || null;
      const prevTopicId = (prevMsg?.topic_id as string) || null;
      if (!currTopicId || currTopicId === prevTopicId) return null;
      const title = topicMap.get(currTopicId)?.title;
      if (!title) return null;
      return (
        <div key={`topic-${currTopicId}-${msg.id}`} className="flex items-center gap-3 my-4 px-4">
          <div className="flex-1 h-px bg-app-border" />
          <div className="text-xs text-app-text-secondary font-medium">
            Started chatting about &ldquo;{title}&rdquo;
          </div>
          <div className="flex-1 h-px bg-app-border" />
        </div>
      );
    },
    [selectedTopicId, topicMap],
  );

  // ── Derived values ────────────────────────────────────
  const otherPerson = otherUser as Record<string, any> | null | undefined;
  const chatTitle = chatPersonName(otherPerson) || 'Conversation';
  const avatarUrl = chatPersonAvatar(otherPerson);
  const otherProfileHref = chatPersonHref(otherPerson);
  const otherHandle = chatPersonHandle(otherPerson);

  const topicStatusColors: Record<string, string> = {
    active: 'bg-green-100 text-green-700',
    completed: 'bg-surface-muted text-app-text-secondary',
    archived: 'bg-surface-muted text-app-text-secondary',
  };

  // The conversation could not be opened: say why instead of "No messages yet",
  // as the room view does, and offer no composer.
  const loadFailureMessage = chat.loadFailure && chat.messages.length === 0
    ? chat.loadFailure === 'forbidden'
      ? "You don't have access to this conversation."
      : chat.loadFailure === 'notFound'
        ? "This conversation isn't available."
        : "We couldn't load this conversation. Check your connection and try again."
    : null;

  return (
    <div className="bg-app-surface-sunken flex flex-col h-full min-h-0 overflow-hidden pb-[var(--fab-lift,0px)]">
      {/* Header */}
      <div className="bg-surface border-b border-app flex-shrink-0 z-10">
        <div className="max-w-3xl mx-auto px-4 sm:px-6 lg:px-8">
          <div className="flex items-center h-14 gap-3">
            <button onClick={() => navigateChatPath(returnTo, router.push)} className="text-app-text-secondary hover:text-app p-1" aria-label="Back">
              <svg className="w-6 h-6" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 19l-7-7 7-7" />
              </svg>
            </button>
            <div className="flex items-center gap-3 flex-1 min-w-0">
              {/* The photo opens the profile the name links to. */}
              <UserAvatarLink href={otherProfileHref}>
                {avatarUrl ? (
                  <Image src={avatarUrl} alt={chatTitle} className="w-10 h-10 rounded-full object-cover flex-shrink-0 bg-surface-muted" width={40} height={40} sizes="40px" quality={75} />
                ) : (
                  <div className="w-10 h-10 rounded-full bg-blue-600 text-white flex items-center justify-center text-sm font-bold flex-shrink-0">
                    {getInitials(chatTitle)}
                  </div>
                )}
              </UserAvatarLink>
              <div className="min-w-0">
                {otherProfileHref ? (
                  <Link href={otherProfileHref} className="block font-semibold text-app truncate">
                    {chatTitle}
                  </Link>
                ) : (
                  <div className="font-semibold text-app truncate">{chatTitle}</div>
                )}
              </div>
            </div>
            {/* Pay a person (money loop): the server says whether this pair may; never for yourself. */}
            {currentUserId && otherUserId !== currentUserId && !loadFailureMessage && (
              <PersonMoney otherUserId={otherUserId} otherName={chatTitle} onDone={() => { void chat.refresh(); }} openWith={initialMoney} />
            )}
            <ChatSearch target={{ otherUserId, currentUserId }} />
            <ChatNotificationPreference target={{ otherUserId, currentUserId }} />
            <button
              onClick={() => setShowDrawer(!showDrawer)}
              className="text-app-muted hover:text-app-text-strong p-1"
              title="Conversation details"
            >
              <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M13 16h-1v-4h-1m1-4h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z" />
              </svg>
            </button>
          </div>
        </div>
      </div>

      {/* Topic selector */}
      {topics.length > 0 && (
        <div className="bg-surface border-b border-app flex-shrink-0">
          <div className="max-w-3xl mx-auto px-4 sm:px-6 lg:px-8 py-2">
            <div className="flex items-center gap-2 overflow-x-auto">
              <button
                onClick={() => selectTopic(null)}
                className={`whitespace-nowrap px-3 py-1.5 rounded-full text-xs font-medium transition-colors ${
                  !selectedTopicId
                    ? 'bg-primary-100 text-primary-700 ring-1 ring-primary-300'
                    : 'bg-surface-muted text-app-text-secondary hover-bg-app'
                }`}
              >
                All
              </button>
              {topics.map(topic => (
                <button
                  key={topic.id}
                  onClick={() => selectTopic(selectedTopicId === topic.id ? null : topic.id)}
                  className={`whitespace-nowrap px-3 py-1.5 rounded-full text-xs font-medium transition-colors flex items-center gap-1 ${
                    selectedTopicId === topic.id
                      ? 'bg-primary-100 text-primary-700 ring-1 ring-primary-300'
                      : 'bg-surface-muted text-app-text-secondary hover-bg-app'
                  }`}
                >
                  <span>{topic.topic_type === 'task' ? '🛠' : '🛒'}</span>
                  <span className="max-w-[140px] truncate">{topic.title}</span>
                </button>
              ))}
            </div>
          </div>
        </div>
      )}

      {loadFailureMessage ? (
        <div className="flex-1 min-h-0 flex flex-col justify-center">
          <ErrorState
            message={loadFailureMessage}
            onRetry={chat.loadFailure === 'unavailable' ? chat.retryLoad : undefined}
          />
        </div>
      ) : (
      <>
      {/* Messages — flex-1 min-h-0 so this area gets a bounded height and can scroll */}
      <div className="flex-1 min-h-0 flex flex-col">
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
          anchorMessageId={chat.contextAnchorId}
          onReturnToLatest={initialMessageId ? () => router.replace(`/app/chat/conversation/${otherUserId}`) : undefined}
          isOwnMessage={isOwnMessage}
          renderTopicDivider={renderTopicDivider}
          onImageClick={handleImageClick}
          onReact={handleReact}
          onRetry={chat.retryMessage}
          onRemovePending={chat.removePendingMessage}
          onEdit={chat.sendRefusal ? undefined : chat.beginEdit}
          onDelete={chat.deleteMessage}
          canChangeMessage={chat.canChangeMessage}
          onReply={chat.directChatError || chat.sendRefusal ? undefined : chat.beginReply}
          onRefresh={() => { void chat.refresh(); }}
          onOpenMessage={openMessage}
        />
      </div>

      {/* Share Address prompt for listing topics */}
      {activeListingId && (
        <div className="bg-surface border-t border-app-border-subtle">
          <div className="max-w-3xl mx-auto px-4 sm:px-6 lg:px-8 py-2">
            <ListingShareAddressButton
              listingId={activeListingId}
              otherUserId={otherUserId}
              currentUserId={currentUserId}
              listingOwnerId={listingOwnerMap[activeListingId]}
            />
          </div>
        </div>
      )}

      {/* Input */}
      <ChatInput
        key={chat.composerDraft.key}
        draft={chat.composerDraft}
        initialText={initialText}
        onSend={handleSend}
        sending={chat.sending}
        typingPeerCount={chat.typingPeerCount}
        onTypingChange={chat.onTypingChange}
        disabled={!!chat.directChatError}
        placeholder={chat.directChatError ? "You can't send messages in this conversation." : 'Message'}
        onAttachAction={handleAttachAction}
        replyingTo={chat.replyingTo}
        onCancelReply={chat.cancelReply}
        editingMessage={chat.editingMessage}
        onCancelEdit={chat.cancelEdit}
        onSaveEdit={chat.saveEdit}
        lockedNote={chat.sendRefusal}
      />
      </>
      )}

      {/* Gig Picker Modal */}
      <GigPickerModal
        open={showGigPicker}
        onClose={() => setShowGigPicker(false)}
        onSelectGig={handleGigSelected}
      />

      {/* Listing Picker Modal */}
      <ListingPickerModal
        open={showListingPicker}
        onClose={() => setShowListingPicker(false)}
        onSelectListing={handleListingSelected}
        otherUserId={otherUserId}
      />

      {/* Image Lightbox */}
      <ImageLightbox
        currentUserId={currentUserId}
        roomId={lightboxImage?.roomId}
        messageId={lightboxImage?.messageId}
        imageUrl={lightboxImage?.url || null}
        title={lightboxImage?.title}
        onClose={() => setLightboxImage(null)}
      />

      {/* Conversation Drawer: rendered into document.body, like the home slide panel, because inside the app's <main>
          (its own stacking context) the app header covered the drawer's top, its title and its close button. */}
      {showDrawer && typeof document !== 'undefined' && createPortal(
        <div className="fixed inset-0 z-[60] flex justify-end" onClick={() => setShowDrawer(false)}>
          <div className="absolute inset-0 bg-black/30" />
          <div
            className="relative w-full max-w-sm bg-surface h-full shadow-xl overflow-y-auto"
            role="dialog"
            aria-modal="true"
            aria-labelledby={drawerTitleId}
            onClick={e => e.stopPropagation()}
          >
            <div className="p-5">
              <div className="flex items-center justify-between mb-6">
                <h2 id={drawerTitleId} className="text-lg font-bold text-app">Chat details</h2>
                <button onClick={() => setShowDrawer(false)} className="text-app-muted hover:text-app-text-strong" aria-label="Close chat details">
                  <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
                  </svg>
                </button>
              </div>

              {/* User info */}
              <div className="flex items-center gap-3 mb-6 pb-4 border-b border-app">
                <UserAvatarLink href={otherProfileHref}>
                  {avatarUrl ? (
                    <Image src={avatarUrl} alt={chatTitle} className="w-12 h-12 rounded-full object-cover bg-surface-muted" width={48} height={48} sizes="48px" quality={75} />
                  ) : (
                    <div className="w-12 h-12 rounded-full bg-blue-600 text-white flex items-center justify-center text-sm font-bold">
                      {getInitials(chatTitle)}
                    </div>
                  )}
                </UserAvatarLink>
                <div>
                  {otherProfileHref ? (
                    <Link href={otherProfileHref} className="font-semibold text-app">
                      {chatTitle}
                    </Link>
                  ) : (
                    <div className="font-semibold text-app">{chatTitle}</div>
                  )}
                  {usernameHandle(otherHandle) && <div className="text-sm text-app-text-secondary">{usernameHandle(otherHandle)}</div>}
                </div>
              </div>

              {/* Christmas cards: the send flow, with this person already chosen by the name shown here (as Send one back
                  opens it) */}
              {cardPersonId && cardArrivals.isSuccess && chatPersonName(otherPerson) ? (
                <div className="mb-6 -mt-2">
                  <button
                    type="button"
                    data-testid="chat.menu.sendCard"
                    onClick={() => { setShowDrawer(false); router.push(sendOneBackPath({ userId: cardPersonId, name: chatTitle })); }}
                    className="w-full flex items-center gap-3 px-3 py-2.5 rounded-lg hover-bg-app transition-colors text-left text-sm font-medium text-app-text-strong"
                  >
                    <NavIcons.christmasMail className="w-5 h-5 flex-shrink-0" aria-hidden />
                    {cardEntry(openCards)}
                  </button>
                </div>
              ) : null}

              {/* Topics section */}
              <div className="mb-6">
                <h3 className="text-xs font-semibold text-app-text-secondary uppercase tracking-wider mb-3">Topics</h3>
                {topics.length === 0 ? (
                  <p className="text-sm text-app-muted">Topics appear when you chat about a task or listing.</p>
                ) : (
                  <div className="space-y-1">
                    {topics.map(topic => (
                      <button
                        key={topic.id}
                        onClick={() => { setSelectedTopicId(topic.id); setShowDrawer(false); }}
                        className="w-full flex items-center gap-3 px-3 py-2.5 rounded-lg hover-bg-app transition-colors text-left"
                      >
                        <span className="text-lg">{topic.topic_type === 'task' ? '🛠' : '🛒'}</span>
                        <div className="min-w-0 flex-1">
                          <div className="text-sm font-medium text-app truncate">{topic.title}</div>
                          <span className={`inline-block mt-0.5 px-2 py-0.5 rounded-full text-[10px] font-medium ${topicStatusColors[topic.status] || 'bg-surface-muted text-app-text-secondary'}`}>
                            {topic.status}
                          </span>
                        </div>
                        <svg className="w-4 h-4 text-app-muted" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 5l7 7-7 7" />
                        </svg>
                      </button>
                    ))}
                  </div>
                )}
              </div>

              {/* Safety section */}
              <div>
                <h3 className="text-xs font-semibold text-app-text-secondary uppercase tracking-wider mb-3">Safety</h3>
                <button
                  onClick={() => {
                    // The report dialog takes the drawer's place: under the drawer's backdrop it got no clicks.
                    setShowDrawer(false);
                    setReportTarget({ userId: otherUserId, generation: safetyScope.current, current: captureSafetyScope() });
                  }}
                  disabled={!currentUserId || currentUserId === otherUserId || blocking}
                  className="w-full flex items-center gap-3 px-3 py-2.5 rounded-lg hover-bg-app transition-colors text-left text-sm text-app-text-strong">
                  <span>🚩</span> Report
                </button>
                <button
                  onClick={handleBlock}
                  disabled={!currentUserId || currentUserId === otherUserId || blocking}
                  aria-busy={blocking}
                  className="w-full flex items-center gap-3 px-3 py-2.5 rounded-lg hover:bg-red-50 transition-colors text-left text-sm text-red-600">
                  <span>🚫</span> {blocking ? 'Blocking…' : `Block ${chatTitle}`}
                </button>
              </div>
            </div>
          </div>
        </div>,
        document.body,
      )}
      {reportTarget && (
        <ReportModal
          key={`${reportTarget.generation}:${reportTarget.userId}`}
          open
          entityType="user"
          onClose={() => { if (reportTarget.current()) setReportTarget(null); }}
          onSubmit={handleReport}
        />
      )}
    </div>
  );
}
