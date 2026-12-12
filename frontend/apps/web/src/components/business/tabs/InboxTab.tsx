'use client';

import { useState, useEffect } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { MessageCircle, AtSign, ChevronRight, FileText, BadgeCheck, Send, CheckCircle2, ShieldAlert } from 'lucide-react';
import * as api from '@pantopus/api';
import { formatTimeAgo } from '@pantopus/ui-utils';
import { chosenUsername } from '@pantopus/utils';
import { useBusinessChatRooms } from '@/hooks/useBusinessChatRooms';
import { useMoneyHub } from '@/components/business/money/useMoneyHub';
import { invoiceFromChatHref } from '@/components/business/money/invoiceFromChat';
import { toast } from '@/components/ui/toast-store';

type Section = 'messages' | 'mentions';

const URL_PATTERN = /(?:https?:\/\/|www\.)/i;

interface Props {
  businessId: string;
}

export default function InboxTab({ businessId }: Props) {
  const router = useRouter();
  // "Nearby Pulse asks" from Overview and Insights open the Mentions section (?section=mentions).
  const searchParams = useSearchParams();
  const [section, setSection] = useState<Section>(() => (searchParams.get('section') === 'mentions' ? 'mentions' : 'messages'));
  const [matchedPosts, setMatchedPosts] = useState<any[]>([]);
  const [weeklyReplies, setWeeklyReplies] = useState<{ used: number; limit: number; remaining: number; resets_at: string | null } | null>(null);
  const [canReplyAsBusiness, setCanReplyAsBusiness] = useState(false);
  const [verificationRequired, setVerificationRequired] = useState(false);
  const [attachmentChoices, setAttachmentChoices] = useState<api.businesses.MatchedPostsResponse['attachment_choices']>(null);
  const [replyingPostId, setReplyingPostId] = useState<string | null>(null);
  const [replyDraft, setReplyDraft] = useState('');
  const [replyAttachmentKey, setReplyAttachmentKey] = useState('message_quote');
  const [replySubmitting, setReplySubmitting] = useState(false);
  const [replyError, setReplyError] = useState('');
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
      setWeeklyReplies(result.weekly_replies || null);
      setCanReplyAsBusiness(Boolean(result.can_reply_as_business));
      setVerificationRequired(Boolean(result.verification_required));
      setAttachmentChoices(result.attachment_choices || null);
    } catch { /* ignore */ }
    finally { setMentionsLoading(false); }
  };

  const buildAttachment = (key: string): api.posts.BusinessReplyAttachmentInput | null => {
    if (!key) return null;
    if (key === 'business_page') return { type: 'business_page' };
    if (key === 'message_quote') return { type: 'message_quote' };
    const [type, id] = key.split(':');
    if (type === 'catalog_item' && id) return { type: 'catalog_item', id };
    if (type === 'plan' && id) return { type: 'plan', plan_id: id };
    if (type === 'booking_link' && id) return { type: 'booking_link', event_type_id: id };
    return null;
  };

  const handleSendBusinessReply = async (postId: string) => {
    const trimmed = replyDraft.trim();
    if (!trimmed || replySubmitting) return;
    if (trimmed.length > 600) {
      setReplyError('Keep business replies to 600 characters or fewer.');
      return;
    }
    if (URL_PATTERN.test(trimmed)) {
      setReplyError('Use Attach Action instead of pasting external links.');
      return;
    }
    setReplySubmitting(true);
    setReplyError('');
    try {
      await api.posts.addComment(postId, {
        comment: trimmed,
        clientRequestId: crypto.randomUUID(),
        postAs: 'business',
        businessId,
        attachment: buildAttachment(replyAttachmentKey),
      });
      toast.success('Business reply posted');
      setReplyingPostId(null);
      setReplyDraft('');
      setReplyAttachmentKey('message_quote');
      void loadMentions();
    } catch (err: unknown) {
      setReplyError(err instanceof Error ? err.message : 'Failed to send reply.');
    } finally {
      setReplySubmitting(false);
    }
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
          <div className="space-y-3">
            {weeklyReplies && (
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-violet-200 dark:border-violet-800 bg-violet-50/70 dark:bg-violet-950/30 px-3.5 py-2.5 text-xs">
                <div className="flex items-center gap-2 font-medium text-violet-800 dark:text-violet-200">
                  <BadgeCheck className="w-4 h-4 text-violet-600 shrink-0" />
                  <span>
                    {weeklyReplies.remaining} of {weeklyReplies.limit} weekly matched-post replies left
                  </span>
                </div>
                <span className="text-[11px] text-violet-700 dark:text-violet-300">
                  Direct mentions &amp; venue tags are unlimited
                </span>
              </div>
            )}
            {verificationRequired && (
              <div className="flex items-center gap-2 rounded-xl border border-amber-200 bg-amber-50 px-3.5 py-2.5 text-xs text-amber-800">
                <ShieldAlert className="w-4 h-4 shrink-0" />
                <span>Verify your business to reply publicly as your business in Pulse.</span>
              </div>
            )}
            {matchedPosts.map((post: any) => {
              const creator = post.creator || {};
              const isReplying = replyingPostId === post.id;
              const basisLabel = post.reply_basis === 'mention'
                ? 'Direct mention'
                : post.reply_basis === 'place_tag'
                  ? 'Venue tag'
                  : 'Category match';
              return (
                <div key={post.id} className="rounded-xl bg-app-surface border border-app-border p-3.5">
                  <div className="flex items-start gap-3">
                    <div className="w-10 h-10 rounded-full bg-violet-100 flex items-center justify-center flex-shrink-0">
                      {creator.profile_picture_url ? (
                        /* eslint-disable-next-line @next/next/no-img-element */
                        <img src={creator.profile_picture_url} alt="" className="w-10 h-10 rounded-full" />
                      ) : (
                        <span className="text-sm font-bold text-violet-600">{(creator.name || '?')[0]?.toUpperCase()}</span>
                      )}
                    </div>
                    <div className="flex-1 min-w-0">
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-2 min-w-0">
                          <span className="text-sm font-medium text-app-text truncate">{creator.name || chosenUsername(creator.username) || 'Someone'}</span>
                          {post.reply_basis && (
                            <span className="rounded-full bg-violet-100 dark:bg-violet-900/50 px-2 py-0.5 text-[10px] font-semibold text-violet-700 dark:text-violet-300 shrink-0">
                              {basisLabel}
                            </span>
                          )}
                        </div>
                        {post.created_at && <span className="text-xs text-app-text-muted flex-shrink-0">{formatTimeAgo(post.created_at)}</span>}
                      </div>
                      {post.title && <p className="text-sm text-app-text line-clamp-1 mt-1">{post.title}</p>}
                      {post.content && post.content !== post.title && (
                        <p className="text-xs text-app-text-secondary line-clamp-3 mt-1">{post.content}</p>
                      )}
                      <div className="flex flex-wrap items-center gap-3 mt-2">
                        {post.like_count > 0 && <span className="text-[11px] text-app-text-muted">{post.like_count} like{post.like_count !== 1 ? 's' : ''}</span>}
                        {post.comment_count > 0 && <span className="text-[11px] text-app-text-muted">{post.comment_count} comment{post.comment_count !== 1 ? 's' : ''}</span>}
                        <button
                          type="button"
                          onClick={() => router.push(`/app/feed/post/${post.id}`)}
                          className="inline-flex items-center gap-0.5 text-xs font-medium text-app-text-secondary hover:text-app-text"
                        >
                          Open post <ChevronRight className="w-3.5 h-3.5" />
                        </button>
                        {post.already_replied ? (
                          <span className="ml-auto inline-flex items-center gap-1 text-xs font-semibold text-emerald-700 dark:text-emerald-400">
                            <CheckCircle2 className="w-3.5 h-3.5" /> Replied
                          </span>
                        ) : canReplyAsBusiness && post.can_reply ? (
                          <button
                            type="button"
                            onClick={() => {
                              setReplyingPostId(isReplying ? null : post.id);
                              setReplyDraft('');
                              setReplyError('');
                            }}
                            className="ml-auto inline-flex items-center gap-1 rounded-lg bg-violet-600 px-2.5 py-1 text-xs font-semibold text-white hover:bg-violet-700 transition"
                          >
                            <Send className="w-3 h-3" /> {isReplying ? 'Cancel' : 'Reply as business'}
                          </button>
                        ) : null}
                      </div>
                    </div>
                  </div>

                  {isReplying && (
                    <div className="mt-3 pt-3 border-t border-app-border space-y-2">
                      <textarea
                        value={replyDraft}
                        onChange={(e) => setReplyDraft(e.target.value)}
                        maxLength={600}
                        rows={3}
                        placeholder="Write a helpful, specific reply (no external links — use Attach Action below)…"
                        className="w-full rounded-lg border border-app-border bg-app-surface px-3 py-2 text-sm text-app-text focus:outline-none focus:ring-2 focus:ring-violet-500"
                      />
                      <div className="flex flex-wrap items-center gap-2 justify-between">
                        <div className="flex items-center gap-2">
                          <label className="text-[11px] text-app-text-muted" htmlFor={`att-${post.id}`}>Attach action:</label>
                          <select
                            id={`att-${post.id}`}
                            value={replyAttachmentKey}
                            onChange={(e) => setReplyAttachmentKey(e.target.value)}
                            className="rounded-lg border border-app-border bg-app-surface px-2 py-1 text-xs text-app-text"
                          >
                            <option value="">None</option>
                            <option value="message_quote">Message for a quote</option>
                            <option value="business_page">View business page</option>
                            {(attachmentChoices?.catalog_items || []).map((item) => (
                              <option key={item.id} value={`catalog_item:${item.id}`}>Item: {item.label}</option>
                            ))}
                            {(attachmentChoices?.plans || []).map((plan) => (
                              <option key={plan.plan_id} value={`plan:${plan.plan_id}`}>Plan: {plan.title}</option>
                            ))}
                            {(attachmentChoices?.booking_links || []).map((et) => (
                              <option key={et.event_type_id} value={`booking_link:${et.event_type_id}`}>Book: {et.name}</option>
                            ))}
                          </select>
                        </div>
                        <div className="flex items-center gap-2">
                          <span className="text-[11px] text-app-text-muted">{replyDraft.trim().length}/600</span>
                          <button
                            type="button"
                            disabled={!replyDraft.trim() || replySubmitting}
                            onClick={() => void handleSendBusinessReply(post.id)}
                            className="rounded-lg bg-violet-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-violet-700 disabled:opacity-40"
                          >
                            {replySubmitting ? 'Sending…' : 'Send reply'}
                          </button>
                        </div>
                      </div>
                      {replyError && <p role="alert" className="text-xs text-red-600">{replyError}</p>}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )
      )}
    </div>
  );
}
