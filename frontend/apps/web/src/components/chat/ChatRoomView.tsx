'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import dynamic from 'next/dynamic';
import { useRouter } from 'next/navigation';
import { useMutation, useQuery } from '@tanstack/react-query';
import * as api from '@pantopus/api';
import type { ChatRoomWithDetails, ChatMessage } from '@pantopus/types';
import { getInitials } from '@pantopus/ui-utils';
import { useChatMessages, getDateKey, formatDateLabel, extractAttachments, chatPersonAvatar, chatPersonHandle, chatPersonHref, chatPersonName } from '../../hooks/useChatMessages';
import { useSocketEvent } from '../../hooks/useSocket';
import ChatMessageList from './ChatMessageList';
import ChatSearch from './ChatSearch';
import ChatNotificationPreference from './ChatNotificationPreference';
import ErrorState from '@/components/ui/ErrorState';
import ChatInput from './ChatInput';
import GigPickerModal from './GigPickerModal';
import ListingPickerModal from './ListingPickerModal';
import ImageLightbox from './ImageLightbox';
import MessageReactionBar from './MessageReactionBar';
import UserIdentityLink from '@/components/user/UserIdentityLink';
import { launchFeatures } from '@/lib/featureFlags';
import { fetchMe, peekMe } from '@/lib/me';
import { navigateChatPath } from '@/hooks/useChatOfflineShell';
import { readCachedChatAccountId, type ChatDraftCommit } from './chatStorage';
import { queryKeys } from '@/lib/query-keys';
import { safeHttpUrl } from '@/lib/safeHttpUrl';
import { ClipboardList, FileText } from 'lucide-react';
import { useMoneyHub } from '@/components/business/money/useMoneyHub';
import { invoiceFromChatHref } from '@/components/business/money/invoiceFromChat';
import PersonMoney from './PersonMoney';
import { chatReplyRoomHref } from './chatOutbox';

// The business's quote form; not in the chat page's own scripts.
const QuoteForms = dynamic(() => import('@/components/quotes/QuoteForms'), { ssr: false });

// Launch cut #4 (Open Gigs): bidding is hidden, so the pre-bid chat limit does not point to it.
const PRE_BID_LIMIT_MESSAGE = launchFeatures.openGigs
  ? 'Message limit reached. Place a bid to continue chatting.'
  : 'Message limit reached.';

export default function ChatRoomView({
  roomId,
  asBusinessUserId,
  returnTo = '/app/chat',
  initialMessageId,
  openQuote = false,
}: {
  roomId: string;
  asBusinessUserId?: string;
  returnTo?: string;
  initialMessageId?: string;
  /** Open the quote form once, as soon as this member may send a quote here ("Send Quote" from Customers). */
  openQuote?: boolean;
}) {
  const router = useRouter();

  // ── Room-specific state ───────────────────────────────
  // Start with this session's already loaded profile (confirmed below), so
  // the saved conversation is read on the first render.
  const [currentUserId, setCurrentUserId] = useState<string | null>(() => (api.getAuthToken() ? peekMe()?.id ?? null : null));
  const [representedUserIds, setRepresentedUserIds] = useState<string[]>([]);
  const [preBidStatus, setPreBidStatus] = useState<Record<string, any> | null>(null);
  const [historicalMessages, setHistoricalMessages] = useState<ChatMessage[]>([]);
  const [historicalRoomId, setHistoricalRoomId] = useState<string | null>(null);

  // ── Attachment modals ───────────────────────────────────
  const [showGigPicker, setShowGigPicker] = useState(false);
  const [showListingPicker, setShowListingPicker] = useState(false);
  const [lightboxImage, setLightboxImage] = useState<{ url: string; title?: string; roomId?: string; messageId?: string } | null>(null);

  // ── Load current user ─────────────────────────────────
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

  // ── Room info: kept with the conversation (the header shows at once on return) ──
  const roomQuery = useQuery({
    queryKey: queryKeys.chatRoom(roomId, asBusinessUserId),
    queryFn: async () => {
      const resp = await (api.chat as Record<string, any> & { getChatRoom?: (id: string, opts?: Record<string, any>) => Promise<{ room?: ChatRoomWithDetails }> }).getChatRoom?.(roomId, {
        ...(asBusinessUserId ? { asBusinessUserId } : {}),
      });
      return resp?.room || null;
    },
    staleTime: 30_000,
    retry: false,
  });
  const roomInfo: ChatRoomWithDetails | null = roomQuery.data ?? null;
  const receiptPeerId = useMemo(() => {
    if (roomInfo?.type !== 'direct' || !currentUserId) return null;
    const identity = asBusinessUserId || currentUserId;
    const participants = (roomInfo.participants || []).filter((participant) => participant.is_active !== false);
    const peers = participants.filter((participant) => (participant.user_id || participant.user?.id) !== identity);
    return participants.length === 2 && peers.length === 1 ? peers[0].user_id || peers[0].user?.id : null;
  }, [roomInfo, currentUserId, asBusinessUserId]);

  const chat = useChatMessages({ roomId, asBusinessUserId, currentUserId, initialMessageId, receiptPeerId });
  const ownMembership = roomInfo?.participants?.find((participant) =>
    (participant.user_id || participant.user?.id) === (asBusinessUserId || currentUserId));
  // Room details are refreshed even when history restores through a cached delta. A closed room, or a group the
  // reader left, keeps its history but takes no messages or reactions; one's own messages can still be deleted.
  // A Plan's chat has no one person to message instead, so it says only that it closed, as the server does.
  const roomReadOnlyNote = roomInfo?.is_active === false
    ? (roomInfo?.type === 'plan' ? 'This chat has closed.' : 'This chat has closed. Message them directly to keep talking.')
    : roomInfo?.type === 'group' && (ownMembership?.is_active === false || ownMembership?.left_at)
      ? 'You are no longer in this conversation. You can still read earlier messages.'
      : null;
  const lockedNote = roomReadOnlyNote || chat.sendRefusal;


  // ── Business identity resolution ──────────────────────
  const isRepresented = useCallback(
    (id: string | null | undefined) => {
      const sid = String(id || '');
      return sid ? representedUserIds.includes(sid) : false;
    },
    [representedUserIds],
  );

  // Every live `chat:<room>` signal refetches the room as a new object (our own read receipt sends one too),
  // so the lookups below key on who is in the room, not on the room object.
  const participantIdsKey = useMemo(() => {
    const participants = Array.isArray(roomInfo?.participants) ? roomInfo.participants : [];
    return Array.from(
      new Set(participants.map((p: Record<string, any>) => String((p?.user_id as string) || ((p?.user as Record<string, any>)?.id as string) || '')).filter(Boolean)),
    ).sort().join(',');
  }, [roomInfo]);

  useEffect(() => {
    if (!currentUserId) { setRepresentedUserIds((prev) => (prev.length ? [] : prev)); return; }
    // Someone in the business's own chat speaks for it (the server checks); any other business is looked up below.
    const represented = new Set<string>([String(currentUserId), ...(asBusinessUserId ? [asBusinessUserId] : [])]);
    const participantIds = new Set(participantIdsKey ? participantIdsKey.split(',') : []);
    let cancelled = false;
    const resolveBusinesses = async () => {
      if (!participantIds.size) return;
      // Only businesses this account belongs to can represent it. Probing every
      // participant turned a large personal group into hundreds of IAM requests.
      const memberships = await api.businesses.getMyBusinesses();
      if (cancelled) return;
      const candidates = Array.from(new Set((memberships.businesses || [])
        .map((membership) => String(membership.business_user_id))
        .filter((id) => id !== String(currentUserId) && id !== asBusinessUserId && participantIds.has(id))));
      const worker = async () => {
        while (!cancelled) {
          const candidateId = candidates.shift();
          if (!candidateId) return;
          try {
            const access = await api.businessIam.getMyBusinessAccess(candidateId);
            // inbox.reply is listed for exactly the people the chat routes let answer for the business.
            if (!cancelled && access?.hasAccess && (access.isOwner || access.permissions?.includes('inbox.reply'))) {
              represented.add(candidateId);
            }
          } catch {}
        }
      };
      await Promise.all(Array.from({ length: Math.min(4, candidates.length) }, worker));
    };
    void resolveBusinesses().catch(() => {}).then(() => {
      if (cancelled) return;
      const next = Array.from(represented).sort();
      setRepresentedUserIds((prev) => (prev.length === next.length && prev.every((id, i) => id === next[i]) ? prev : next));
    });
    return () => { cancelled = true; };
  }, [participantIdsKey, currentUserId, asBusinessUserId]);

  // ── Pre-bid status ────────────────────────────────────
  const loadPreBidStatus = useCallback(async () => {
    try {
      const status = await api.chat.getPreBidStatus(roomId);
      setPreBidStatus(status);
    } catch {
      setPreBidStatus(null);
    }
  }, [roomId]);

  useEffect(() => { loadPreBidStatus(); }, [loadPreBidStatus]);

  // ── Historical messages from other rooms ──────────────
  // The person this room is with, once we know which participants we represent (before that, we would pick
  // ourselves, and a "conversation with yourself" spans every room we're in). The history and its read
  // receipt load once per person: keyed on the room object, each receipt's own signal reloaded them in a loop.
  const historyPeerId = useMemo(() => {
    if (!roomInfo || !currentUserId || !representedUserIds.includes(String(currentUserId))) return null;
    // Only a room with one other person (a direct or task chat) has a history with them; a group's room,
    // such as a Support Train's, is with everyone in it.
    if (roomInfo.type !== 'direct' && roomInfo.type !== 'gig') return null;
    const participants = roomInfo?.participants || [];
    const nonCurrent = participants.filter((p: Record<string, any>) => !isRepresented((p.user_id as string) || ((p.user as Record<string, any>)?.id as string)));
    const ownerParticipant = participants.find((p: Record<string, any>) => p.role === 'owner');
    const iRepresentOwner = Boolean(ownerParticipant && isRepresented((ownerParticipant.user_id as string) || ((ownerParticipant.user as Record<string, any>)?.id as string)));
    const other = (iRepresentOwner
      ? (nonCurrent.find((p: Record<string, any>) => p.role !== 'owner') || nonCurrent[0])
      : (ownerParticipant || nonCurrent[0])) as Record<string, any> | undefined;
    const otherUser = other?.user as Record<string, any> | undefined;
    const otherUserId = otherUser?.id as string | undefined;
    return otherUserId && !isRepresented(otherUserId) ? String(otherUserId) : null;
  }, [roomInfo, currentUserId, representedUserIds, isRepresented]);

  useEffect(() => {
    if (!historyPeerId) { setHistoricalMessages([]); setHistoricalRoomId(null); return; }
    let cancelled = false;
    (async () => {
      try {
        const convResp = await ((api.chat as Record<string, any>).getConversationMessages as ((id: string, opts?: Record<string, any>) => Promise<{ messages?: ChatMessage[]; roomIds?: string[] }>) | undefined)?.(historyPeerId, {
          // This is a preview outside the paginated timeline. The existing
          // person conversation below owns complete history and search.
          limit: 50,
          ...(asBusinessUserId ? { asBusinessUserId } : {}),
        });
        if (cancelled) return;
        const allConvMessages = (convResp?.messages || []).filter(Boolean);
        setHistoricalMessages(allConvMessages.filter((m: ChatMessage) => String(m?.room_id || '') !== String(roomId)));
        const roomIds = Array.isArray(convResp?.roomIds) ? convResp.roomIds : [];
        const firstOtherRoomId = roomIds.find((rid: string) => String(rid) !== String(roomId)) || null;
        setHistoricalRoomId(firstOtherRoomId ? String(firstOtherRoomId) : null);
      } catch { if (!cancelled) { setHistoricalMessages([]); setHistoricalRoomId(null); } }
    })();
    return () => { cancelled = true; };
  }, [historyPeerId, roomId, asBusinessUserId]);

  // ── Ownership check ───────────────────────────────────
  const isOwnMessage = useCallback(
    (msg: ChatMessage) => isRepresented(msg.user_id || msg.sender_id || (msg.sender as Record<string, any>)?.id as string),
    [isRepresented],
  );

  // ── Send with pre-bid check ───────────────────────────
  const handleSend = useCallback(
    async (text: string, files?: File[], draft?: ChatDraftCommit) => {
      if (lockedNote) throw new Error(lockedNote);
      if (preBidStatus?.is_pre_bid && (preBidStatus.messages_remaining || 0) <= 0) {
        chat.setError(PRE_BID_LIMIT_MESSAGE);
        throw new Error(PRE_BID_LIMIT_MESSAGE);
      }
      try {
        await chat.sendMessage(text, files, draft);
        if (preBidStatus?.is_pre_bid) await loadPreBidStatus();
      } catch (e: unknown) {
        const err = e as { code?: string; message?: string };
        const errMsg = err?.code === 'PRE_BID_LIMIT'
          ? PRE_BID_LIMIT_MESSAGE
          : (err?.message || 'Failed to send');
        chat.setError(errMsg);
        // Let the existing composer restore the text and attachments for retry.
        throw e;
      }
    },
    [chat, preBidStatus, loadPreBidStatus, lockedNote],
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
      });
    },
  });

  const handleGigSelected = useCallback((gig: { id: string; title: string; category: string | null; price: number | null; status: string }) => {
    setShowGigPicker(false);
    gigSendMutation.mutate(gig);
  }, [gigSendMutation]);

  const listingSendMutation = useMutation({
    mutationFn: async (listing: { id: string; title: string; category: string | null; price: number | null; condition: string | null; status: string; imageUrl: string | null; isFree: boolean }) => {
      return chat.sendSharedMessage({
        text: listing.title,
        messageType: 'listing_offer',
        metadata: { listingId: listing.id, title: listing.title, category: listing.category, price: listing.price, condition: listing.condition, status: listing.status, imageUrl: listing.imageUrl, isFree: listing.isFree },
      });
    },
  });

  const handleListingSelected = useCallback((listing: { id: string; title: string; category: string | null; price: number | null; condition: string | null; status: string; imageUrl: string | null; isFree: boolean }) => {
    setShowListingPicker(false);
    listingSendMutation.mutate(listing);
  }, [listingSendMutation]);

  const handleImageClick = useCallback((url: string, title?: string, roomId?: string, messageId?: string) => {
    setLightboxImage({ url, title, roomId, messageId });
  }, []);

  const openMessage = useCallback((messageId: string) => {
    router.push(chatReplyRoomHref(roomId, asBusinessUserId, messageId));
  }, [asBusinessUserId, roomId, router]);

  // ── Reaction handler ────────────────────────────────
  const handleReact = useCallback(async (messageId: string, emoji: string, reacted?: boolean) => {
    await chat.reactToMessage(messageId, emoji, reacted);
  }, [chat.reactToMessage]);

  useSocketEvent('message:reaction_updated', useCallback((data: { messageId?: string; reactions?: Array<{ reaction: string; count: number; users: Array<{ id: string; name: string }>; reacted_by_me?: boolean }> }) => {
    if (!data?.messageId) return;
    const adjustedReactions = (data.reactions || []).map((reaction) => ({
      ...reaction,
      reacted_by_me: currentUserId ? reaction.users.some((user) => user.id === currentUserId) : false,
    }));
    setHistoricalMessages((prev) => prev.map((message) => (
      String(message?.id || '') === String(data.messageId)
        ? { ...message, reactions: adjustedReactions }
        : message
    )));
  }, [currentUserId]));

  // ── Derive chat title ─────────────────────────────────
  const participants = roomInfo?.participants || [];
  const nonCurrentParticipants = participants.filter((p: Record<string, any>) => !isRepresented((p.user_id as string) || ((p.user as Record<string, any>)?.id as string)));
  const ownerParticipant = participants.find((p: Record<string, any>) => p.role === 'owner');
  const iRepresentOwner = Boolean(ownerParticipant && isRepresented((ownerParticipant.user_id as string) || ((ownerParticipant.user as Record<string, any>)?.id as string)));
  const otherParticipant =
    roomInfo?.type === 'gig'
      ? (iRepresentOwner
          ? (nonCurrentParticipants.find((p: Record<string, any>) => p.role !== 'owner') || nonCurrentParticipants[0])
          : ownerParticipant || nonCurrentParticipants[0])
      : (nonCurrentParticipants.find((p: Record<string, any>) => p.role !== 'owner') || nonCurrentParticipants[0]);
  const otherUser = (otherParticipant as Record<string, any>)?.user as Record<string, any> | undefined;
  // A Support Train's chat goes by the train's title, and its title opens the train.
  const supportTrainId = roomInfo?.type === 'support_train' ? roomInfo.support_train_id || null : null;
  const isPersonRoom = roomInfo?.type === 'direct' || roomInfo?.type === 'gig';
  const chatTitle = (!isPersonRoom ? roomInfo?.name || roomInfo?.room_name : null)
    || (isPersonRoom ? chatPersonName(otherUser) : null)
    || roomInfo?.name
    || 'Conversation';
  const otherProfileHref = supportTrainId ? `/app/support-trains/${supportTrainId}` : isPersonRoom ? chatPersonHref(otherUser) : null;

  // "Send invoice" (money loop, step 1): a business's one-to-one conversation with a customer opens the business's send
  // form with that person chosen, for a member who may send invoices. The server checks the person again on send.
  const moneyHub = useMoneyHub(asBusinessUserId || '', Boolean(asBusinessUserId) && isPersonRoom);
  const invoicePersonId = otherUser?.id ? String(otherUser.id) : null;
  const canInvoiceHere = Boolean(asBusinessUserId && isPersonRoom && moneyHub.data?.can_manage && invoicePersonId
    && invoicePersonId !== asBusinessUserId && !isRepresented(invoicePersonId) && nonCurrentParticipants.length === 1);
  // "Send quote" (Wave C): the same conversation, for a member who may send quotes.
  const canQuoteHere = Boolean(asBusinessUserId && isPersonRoom && moneyHub.data?.can_quote && invoicePersonId && !lockedNote
    && invoicePersonId !== asBusinessUserId && !isRepresented(invoicePersonId) && nonCurrentParticipants.length === 1);
  const [quoteOpen, setQuoteOpen] = useState(false);
  const quoteAsked = useRef(openQuote);
  useEffect(() => {
    if (!quoteAsked.current || !canQuoteHere) return;
    quoteAsked.current = false;
    setQuoteOpen(true);
  }, [canQuoteHere]);
  const sendInvoice = () => {
    if (!asBusinessUserId || !invoicePersonId) return;
    router.push(invoiceFromChatHref(asBusinessUserId, {
      id: invoicePersonId,
      name: chatPersonName(otherUser) || 'Customer',
      username: chatPersonHandle(otherUser) || null,
      avatarUrl: chatPersonAvatar(otherUser) || null,
    }, `${window.location.pathname}${window.location.search}`));
  };

  // ── Historical messages header ────────────────────────
  const historicalHeader = historicalRoomId && historyPeerId ? (
    <div className="mb-5">
      <div className="flex items-center justify-center my-4">
        <div className="bg-violet-100 text-violet-700 text-xs font-medium px-3 py-1 rounded-full">
          Earlier messages with this person
        </div>
      </div>
      {(() => {
        const groups: { dateKey: string; label: string; msgs: ChatMessage[] }[] = [];
        let lastKey = '';
        historicalMessages.forEach((m: ChatMessage) => {
          const dKey = getDateKey(m?.created_at);
          if (dKey !== lastKey) {
            groups.push({ dateKey: dKey, label: dKey ? formatDateLabel(dKey) : '', msgs: [] });
            lastKey = dKey;
          }
          groups[groups.length - 1]?.msgs.push(m);
        });
        return groups.map((group) => (
          <div key={`hist-group-${group.dateKey || 'unknown'}`}>
            <div className="flex items-center justify-center my-3">
              <div className="bg-violet-100 text-violet-700 text-[11px] font-medium px-3 py-1 rounded-full">
                {group.label || 'Unknown date'}
              </div>
            </div>
            {group.msgs.map((m: ChatMessage) => {
              const sender = m.sender as Record<string, any> | undefined;
              const isMine = isRepresented(m.user_id || m.sender_id || (sender?.id as string));
              const who = chatPersonName(sender) || 'Someone';
              const ts = m.created_at ? new Date(m.created_at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : '';
              const msgText = m.message_text || m.message || '';
              const attachments = extractAttachments(m);
              // A card or a line the server wrote: its readable sentence, centered.
              if (m.message_type === 'system' || m.type === 'system') {
                return <p key={`hist-${m.id}`} className="my-2 px-6 text-center text-xs text-app-text-secondary">{msgText}</p>;
              }
              return (
                <div key={`hist-${m.id}`} className={`flex mb-1 ${isMine ? 'justify-end' : 'justify-start'}`}>
                  <div className={`max-w-[75%] ${isMine ? 'order-1' : ''}`}>
                    {!isMine && (
                      <div className="mb-0.5 ml-1">
                        <UserIdentityLink
                          userId={sender?.id as string}
                          username={chatPersonHandle(sender)}
                          displayName={who}
                          avatarUrl={chatPersonAvatar(sender)}
                          textClassName="text-xs text-app-muted"
                        />
                      </div>
                    )}
                    <div className={`px-3.5 py-2 rounded-2xl text-sm whitespace-pre-wrap ${
                      isMine ? 'bg-violet-600 text-white rounded-br-md' : 'bg-violet-50 text-app border border-violet-200 rounded-bl-md'
                    }`}>
                      {msgText}
                      {attachments.length > 0 && (
                        <div className="mt-2 space-y-1">
                          {attachments.map((a: { file_url?: string; original_filename?: string }, i: number) => (
                            <a key={`${m.id}-hist-att-${i}`} href={safeHttpUrl(a.file_url, { sitePath: true }) ?? '#'} target="_blank" rel="noopener noreferrer"
                              className={`block text-xs underline ${isMine ? 'text-violet-100' : 'text-violet-700'}`}>
                              {a.original_filename || `Attachment ${i + 1}`}
                            </a>
                          ))}
                        </div>
                      )}
                    </div>
                    <div className={`text-[10px] text-app-muted mt-0.5 ${isMine ? 'text-right mr-1' : 'ml-1'}`}>{ts}</div>
                    {Array.isArray((m as ChatMessage & { reactions?: unknown[] }).reactions) && ((m as ChatMessage & { reactions?: unknown[] }).reactions?.length || 0) > 0 && (
                      <MessageReactionBar
                        reactions={((m as ChatMessage & { reactions?: any[] }).reactions || []) as any}
                        // An earlier conversation's message isn't in this room's list, so say which state the tap asks for.
                        onReact={(emoji) => { void handleReact(String(m.id), emoji, !(m.reactions || []).some((r) => r.reaction === emoji && r.reacted_by_me)); }}
                      />
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        ));
      })()}
      {historicalRoomId && (
        <div className="text-center mt-2">
          <button onClick={() => router.push(`/app/chat/conversation/${historyPeerId}${asBusinessUserId ? `?asBusinessUserId=${encodeURIComponent(asBusinessUserId)}` : ''}`)} className="text-xs text-violet-600 hover:text-violet-800">
            Open full conversation
          </button>
        </div>
      )}
      <div className="flex items-center justify-center my-4">
        <div className="bg-app-surface-raised text-app-text-secondary text-xs font-medium px-3 py-1 rounded-full">
          Task conversation starts below
        </div>
      </div>
    </div>
  ) : null;

  const inputDisabled = preBidStatus?.is_pre_bid && (preBidStatus.messages_remaining || 0) <= 0;

  // The conversation could not be opened: say why, and offer no composer.
  const loadFailureMessage = chat.loadFailure && chat.messages.length === 0
    ? chat.loadFailure === 'forbidden'
      ? "You don't have access to this conversation."
      : chat.loadFailure === 'notFound'
        ? "This conversation isn't available."
        : "We couldn't load this conversation. Check your connection and try again."
    : null;

  return (
    <div className="bg-app-surface-sunken flex flex-col h-full min-h-0 overflow-hidden pb-[var(--fab-lift,0px)]">
      {/* Chat toolbar */}
      <div className="bg-surface border-b border-app flex-shrink-0 z-10">
        <div className="max-w-3xl mx-auto px-4 sm:px-6 lg:px-8">
          <div className="flex items-center h-14 gap-3">
            <button onClick={() => navigateChatPath(returnTo, router.push)} className="text-app-text-secondary hover:text-app p-1" aria-label="Back">
              <svg className="w-6 h-6" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 19l-7-7 7-7" />
              </svg>
            </button>
            <div className="flex items-center gap-3 flex-1 min-w-0">
              <div className="w-10 h-10 rounded-full bg-blue-600 text-white flex items-center justify-center text-sm font-bold flex-shrink-0">
                {getInitials(chatTitle)}
              </div>
              <div className="min-w-0">
                <h1 className="text-base font-normal">
                  {otherProfileHref ? (
                    <Link href={otherProfileHref} className="block font-semibold text-app truncate">
                      {chatTitle}
                    </Link>
                  ) : (
                    <span className="block font-semibold text-app truncate">{chatTitle}</span>
                  )}
                </h1>
                {roomInfo?.type === 'gig' && chatTitle !== 'Conversation' && (
                  <div className="text-xs text-app-muted">Task Chat</div>
                )}
                {supportTrainId && (
                  <div className="text-xs text-app-muted">Support Train</div>
                )}
              </div>
            </div>
            {/* Pay a person (money loop): a one-to-one chat between two people, as yourself; the server decides the rest. */}
            {!asBusinessUserId && roomInfo?.type === 'direct' && invoicePersonId && currentUserId && invoicePersonId !== currentUserId
              && nonCurrentParticipants.length === 1 && (
              <PersonMoney otherUserId={invoicePersonId} otherName={chatTitle} onDone={() => { void chat.refresh(); }} />
            )}
            {canQuoteHere && (
              // Phone width: + has it, so the customer's name keeps its room.
              <button type="button" onClick={() => setQuoteOpen(true)} data-testid="chat-send-quote"
                className="hidden shrink-0 items-center gap-1.5 rounded-full border border-violet-200 bg-violet-50 px-3 py-1.5 text-xs font-semibold text-violet-700 hover:bg-violet-100 sm:flex">
                <ClipboardList className="h-4 w-4" aria-hidden /> Send quote
              </button>
            )}
            {canInvoiceHere && (
              // Phone width: a round button like the header's others, so the customer's name keeps its room.
              <button type="button" onClick={sendInvoice} data-testid="chat-send-invoice" aria-label="Send invoice" title="Send invoice"
                className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full border border-violet-200 bg-violet-50 text-xs font-semibold text-violet-700 hover:bg-violet-100 sm:h-auto sm:w-auto sm:gap-1.5 sm:px-3 sm:py-1.5">
                <FileText className="h-5 w-5 sm:h-4 sm:w-4" aria-hidden />
                <span className="hidden sm:inline">Send invoice</span>
              </button>
            )}
            <ChatSearch target={{ roomId, asBusinessUserId, currentUserId }} />
            <ChatNotificationPreference target={{ roomId, asBusinessUserId, currentUserId }} />
            <button onClick={() => chat.refresh()} className="text-sm font-semibold text-primary-700 hover:text-primary-800 p-1" aria-label="Refresh messages">
              <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 4v5h.582m15.356 2A8.001 8.001 0 004.582 9m0 0H9m11 11v-5h-.581m0 0a8.003 8.003 0 01-15.357-2m15.357 2H15" />
              </svg>
            </button>
          </div>
        </div>
      </div>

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
          asBusinessUserId={asBusinessUserId}
          messages={chat.messages}
          loading={chat.loading}
          // A conversation that takes no messages says why in place of the composer instead.
          error={lockedNote ? null : chat.error}
          hasMore={chat.hasMore}
          loadingOlder={chat.loadingOlder}
          onLoadOlder={chat.loadOlder}
          onVisibleMessage={chat.onVisibleMessage}
          anchorMessageId={chat.contextAnchorId}
          onReturnToLatest={initialMessageId ? () => router.replace(`/app/chat/${roomId}${asBusinessUserId ? `?asBusinessUserId=${encodeURIComponent(asBusinessUserId)}` : ''}`) : undefined}
          isOwnMessage={isOwnMessage}
          headerContent={historicalHeader}
          onImageClick={handleImageClick}
          onReact={roomReadOnlyNote ? undefined : handleReact}
          onRetry={chat.retryMessage}
          onRemovePending={chat.removePendingMessage}
          onEdit={lockedNote ? undefined : chat.beginEdit}
          onDelete={chat.deleteMessage}
          canChangeMessage={chat.canChangeMessage}
          onReply={inputDisabled || lockedNote ? undefined : chat.beginReply}
          onRefresh={() => { void chat.refresh(); }}
          onOpenMessage={openMessage}
        />
      </div>

      {/* Pre-bid chat limit banner */}
      {preBidStatus?.is_pre_bid && (
        <div className="bg-amber-50 border-t border-amber-200">
          <div className="max-w-3xl mx-auto px-4 sm:px-6 lg:px-8 py-2">
            {(preBidStatus.messages_remaining || 0) > 0 ? (
              <div className="flex items-center justify-between">
                <p className="text-xs text-amber-800">
                  <span className="font-semibold">{preBidStatus.messages_remaining}</span>{launchFeatures.openGigs ? ' pre-bid' : ''}
                  {preBidStatus.messages_remaining === 1 ? ' message' : ' messages'} remaining
                </p>
                <div className="flex gap-1">
                  {Array.from({ length: preBidStatus.messages_limit }).map((_, i) => (
                    <div key={i} className={`w-2 h-2 rounded-full ${i < (preBidStatus.messages_sent || 0) ? 'bg-amber-400' : 'bg-amber-200'}`} />
                  ))}
                </div>
              </div>
            ) : (
              <div className="flex items-center justify-between">
                <p className="text-xs text-amber-800 font-medium">{PRE_BID_LIMIT_MESSAGE}</p>
                {launchFeatures.openGigs && preBidStatus.gig_id && (
                  <button onClick={() => router.push(`/app/gigs/${preBidStatus.gig_id}`)}
                    className="text-xs bg-primary-600 text-white px-3 py-1 rounded-full hover:bg-primary-700 font-medium">
                    Place a Bid
                  </button>
                )}
              </div>
            )}
          </div>
        </div>
      )}

      {/* Input */}
      <ChatInput
        key={chat.composerDraft.key}
        draft={chat.composerDraft}
        onSend={handleSend}
        sending={chat.sending}
        typingPeerCount={chat.typingPeerCount}
        onTypingChange={chat.onTypingChange}
        disabled={inputDisabled}
        placeholder={inputDisabled ? (launchFeatures.openGigs ? 'Place a bid to continue chatting…' : 'Message limit reached') : 'Type a message…'}
        onAttachAction={handleAttachAction}
        attachExtras={[
          ...(canQuoteHere ? [{ key: 'quote', icon: '📝', label: 'Send quote', onSelect: () => setQuoteOpen(true) }] : []),
          ...(canInvoiceHere ? [{ key: 'invoice', icon: '🧾', label: 'Send invoice', onSelect: sendInvoice }] : []),
        ]}
        replyingTo={chat.replyingTo}
        onCancelReply={chat.cancelReply}
        editingMessage={chat.editingMessage}
        onCancelEdit={chat.cancelEdit}
        onSaveEdit={chat.saveEdit}
        lockedNote={lockedNote}
      />
      </>
      )}

      {quoteOpen && canQuoteHere && asBusinessUserId && invoicePersonId && (
        <QuoteForms dialog={{ kind: 'new', businessId: asBusinessUserId, customer: { id: invoicePersonId, name: chatPersonName(otherUser) || 'Customer' } }}
          onClose={() => setQuoteOpen(false)} onSent={() => { void chat.refresh(); }} />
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
    </div>
  );
}
