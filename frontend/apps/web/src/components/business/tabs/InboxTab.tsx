'use client';

import { useState, useEffect } from 'react';
import { useRouter } from 'next/navigation';
import { MessageCircle, AtSign, ChevronRight, FileText } from 'lucide-react';
import * as api from '@pantopus/api';
import { formatTimeAgo } from '@pantopus/ui-utils';
import { chosenUsername } from '@pantopus/utils';
import { useBusinessChatRooms } from '@/hooks/useBusinessChatRooms';
import { useMoneyHub } from '@/components/business/money/useMoneyHub';
import { invoiceFromChatHref } from '@/components/business/money/invoiceFromChat';

type Section = 'messages' | 'mentions';

interface Props {
  businessId: string;
}

export default function InboxTab({ businessId }: Props) {
  const router = useRouter();
  const [section, setSection] = useState<Section>('messages');
  const [matchedPosts, setMatchedPosts] = useState<any[]>([]);
  const [mentionsLoading, setMentionsLoading] = useState(false);
  const { rooms, totalUnread, loading: roomsLoading, failure: roomsFailure, error: roomsError, hasMore, loadingMore, refresh: loadRooms, loadMore } = useBusinessChatRooms(businessId, section === 'messages');
  const loading = section === 'messages' ? roomsLoading : mentionsLoading;
  // "Send invoice" beside a one-to-one conversation with a customer (money loop, step 1), for a member who may send them.
  const canInvoice = Boolean(useMoneyHub(businessId).data?.can_manage);

  const loadMentions = async () => {
    setMentionsLoading(true);
    try {
      const result = await api.businesses.getMatchedPosts(businessId, { page_size: 30 });
      setMatchedPosts(result.posts || []);
    } catch { /* ignore */ }
    finally { setMentionsLoading(false); }
  };

  useEffect(() => {
    if (section === 'mentions') void loadMentions();
  }, [section, businessId]); // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <div>
      <div className="flex items-center justify-between mb-4">
        <h2 className="text-lg font-semibold text-app-text">
          Inbox{totalUnread > 0 ? ` (${totalUnread})` : ''}
        </h2>
        <button onClick={() => section === 'messages' ? loadRooms() : loadMentions()}
          className="text-xs text-violet-600 font-medium hover:underline">Refresh</button>
      </div>

      {/* Section toggle */}
      <div className="flex gap-2 mb-4">
        <button onClick={() => setSection('messages')}
          className={`flex items-center gap-1.5 px-4 py-2 rounded-full border text-sm font-medium transition ${
            section === 'messages'
              ? 'border-violet-500 bg-violet-50 text-violet-700'
              : 'border-app-border text-app-text-secondary hover:bg-app-hover'
          }`}>
          <MessageCircle className="w-4 h-4" /> Messages
        </button>
        <button onClick={() => setSection('mentions')}
          className={`flex items-center gap-1.5 px-4 py-2 rounded-full border text-sm font-medium transition ${
            section === 'mentions'
              ? 'border-violet-500 bg-violet-50 text-violet-700'
              : 'border-app-border text-app-text-secondary hover:bg-app-hover'
          }`}>
          <AtSign className="w-4 h-4" /> Mentions
        </button>
      </div>

      {section === 'messages' && roomsError && rooms.length > 0 && <p role="alert" className="mb-3 text-sm text-red-600">{roomsError}</p>}
      {loading ? (
        <div className="flex items-center justify-center py-16"><div className="animate-spin h-8 w-8 border-2 border-violet-600 border-t-transparent rounded-full" /></div>
      ) : section === 'messages' && roomsFailure ? (
        <div className="text-center py-16">
          <p className="text-sm font-medium text-app-text mb-1">
            {roomsFailure === 'forbidden' ? "Your role can't see the business inbox" : "Couldn't load messages"}
          </p>
          {roomsFailure === 'forbidden' ? (
            <p className="text-xs text-app-text-secondary">The business owner can change your role.</p>
          ) : (
            <button onClick={() => void loadRooms()} className="text-sm text-violet-600 hover:underline">Try again</button>
          )}
        </div>
      ) : section === 'messages' ? (
        rooms.length === 0 ? (
          <div className="text-center py-16">
            <MessageCircle className="w-12 h-12 mx-auto text-app-text-muted mb-3" />
            <p className="text-sm text-app-text-secondary">No messages yet</p>
          </div>
        ) : (
          <div className="space-y-2">
            {rooms.map((room) => {
              // GET /api/chat/business/:id/rooms sends the other party and the last message as flat fields.
              const title = room.other_participant_name || chosenUsername(room.other_participant_username) || room.room_name || 'Chat';
              const avatarUrl = room.other_participant_identity?.avatarUrl || null;
              const unread = room.unread_count > 0;

              return (
                // The team member isn't a participant of the crew's rooms, so they open in the crew's own chat.
                <div key={room.id} className="flex items-stretch gap-2">
                <button onClick={() => router.push(`/app/businesses/${businessId}/chat/${room.id}`)}
                  className={`min-w-0 flex-1 flex items-center gap-3 p-3.5 rounded-xl border text-left transition hover:bg-app-hover ${
                    unread ? 'bg-violet-50 border-violet-200' : 'bg-app-surface border-app-border'
                  }`}>
                  {/* Avatar */}
                  <div className="w-10 h-10 rounded-full bg-violet-100 flex items-center justify-center flex-shrink-0">
                    {avatarUrl ? (
                      /* eslint-disable-next-line @next/next/no-img-element */
                      <img src={avatarUrl} alt="" className="w-10 h-10 rounded-full" />
                    ) : (
                      <span className="text-sm font-bold text-violet-600">{title[0]?.toUpperCase()}</span>
                    )}
                  </div>
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center justify-between">
                      <span className={`text-sm truncate ${unread ? 'font-bold text-app-text' : 'font-medium text-app-text'}`}>
                        {title}
                      </span>
                      {room.last_message_at && <span className="text-xs text-app-text-muted flex-shrink-0 ml-2">{formatTimeAgo(room.last_message_at)}</span>}
                    </div>
                    {room.last_message_preview && (
                      <p className={`text-xs truncate mt-0.5 ${unread ? 'text-app-text font-medium' : 'text-app-text-secondary'}`}>
                        {room.last_message_preview}
                      </p>
                    )}
                  </div>
                  {unread && (
                    <span className="bg-violet-600 text-white text-[10px] font-bold min-w-[20px] h-5 rounded-full flex items-center justify-center flex-shrink-0">
                      {room.unread_count}
                    </span>
                  )}
                </button>
                {canInvoice && room.room_type === 'direct' && room.other_participant_id && (
                  <button type="button" data-testid={`inbox-send-invoice-${room.id}`}
                    aria-label={`Send invoice to ${title}`}
                    onClick={() => router.push(invoiceFromChatHref(businessId, {
                      id: String(room.other_participant_id), name: title, username: room.other_participant_username || null, avatarUrl,
                    }, `/app/businesses/${businessId}/chat/${room.id}`))}
                    className="flex shrink-0 flex-col items-center justify-center gap-0.5 rounded-xl border border-app-border bg-app-surface px-3 text-[11px] font-semibold text-violet-700 hover:bg-violet-50">
                    <FileText className="h-4 w-4" aria-hidden />
                    Invoice
                  </button>
                )}
                </div>
              );
            })}
            {hasMore && <div className="pt-2 text-center">
              <button onClick={() => void loadMore()} disabled={loadingMore} className="text-sm text-violet-600 hover:underline disabled:opacity-50">
                {loadingMore ? 'Loading…' : 'Load more conversations'}
              </button>
            </div>}
          </div>
        )
      ) : (
        matchedPosts.length === 0 ? (
          <div className="text-center py-16">
            <AtSign className="w-12 h-12 mx-auto text-app-text-muted mb-3" />
            <p className="text-sm text-app-text-secondary">No posts mention your business yet</p>
          </div>
        ) : (
          <div className="space-y-2">
            {matchedPosts.map((post: any) => {
              const creator = post.creator || {};
              return (
                <button key={post.id} onClick={() => router.push(`/app/feed/post/${post.id}`)}
                  className="w-full flex items-center gap-3 p-3.5 rounded-xl bg-app-surface border border-app-border text-left transition hover:bg-app-hover">
                  <div className="w-10 h-10 rounded-full bg-violet-100 flex items-center justify-center flex-shrink-0">
                    {creator.profile_picture_url ? (
                      /* eslint-disable-next-line @next/next/no-img-element */
                      <img src={creator.profile_picture_url} alt="" className="w-10 h-10 rounded-full" />
                    ) : (
                      <span className="text-sm font-bold text-violet-600">{(creator.name || '?')[0]?.toUpperCase()}</span>
                    )}
                  </div>
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center justify-between">
                      <span className="text-sm font-medium text-app-text truncate">{creator.name || chosenUsername(creator.username) || 'Someone'}</span>
                      {post.created_at && <span className="text-xs text-app-text-muted flex-shrink-0 ml-2">{formatTimeAgo(post.created_at)}</span>}
                    </div>
                    <p className="text-xs text-app-text-secondary truncate mt-0.5">{post.title || post.content}</p>
                    <div className="flex gap-3 mt-1">
                      {post.like_count > 0 && <span className="text-[11px] text-app-text-muted">{post.like_count} like{post.like_count !== 1 ? 's' : ''}</span>}
                      {post.comment_count > 0 && <span className="text-[11px] text-app-text-muted">{post.comment_count} comment{post.comment_count !== 1 ? 's' : ''}</span>}
                    </div>
                  </div>
                  <ChevronRight className="w-4 h-4 text-app-text-muted flex-shrink-0" />
                </button>
              );
            })}
          </div>
        )
      )}
    </div>
  );
}
