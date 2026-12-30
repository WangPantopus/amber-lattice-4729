'use client';

import Image from 'next/image';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { chatFromHere } from '@/lib/chatReturn';
import { useState, useRef, useEffect, useMemo } from 'react';
import { useQuery } from '@tanstack/react-query';
import { ArrowUpRight, BadgeCheck, Building2, ChevronDown, ChevronUp, Heart, ImagePlus, Link2, MessageSquare, Smile, X } from 'lucide-react';
import UserAvatarLink from '@/components/user/UserAvatarLink';
import UserIdentityLink from '@/components/user/UserIdentityLink';
import EmojiPickerPopover from '@/components/chat/EmojiPickerPopover';
import { confirmStore } from '@/components/ui/confirm-store';
import ReportModal from '@/components/ui/ReportModal';
import { toast } from '@/components/ui/toast-store';
import * as api from '@pantopus/api';
import FeedMediaImage from './FeedMediaImage';
import { formatTimeAgo as timeAgo } from '@pantopus/ui-utils';
import type { Post, PostComment } from '@pantopus/types';
import { PostLinkContent } from './LinkPreviewCard';
import { chosenUsername } from '@pantopus/utils';
import { useMe } from '@/lib/me';
import { queryKeys } from '@/lib/query-keys';
import PostAsChoice, { type PostAsValue } from '@/components/penName/PostAsChoice';
import { withPageSource } from '@/components/business/public/publicEvents';
import { MadeUpAuthorName, MadeUpAuthorPicture, MadeUpNameMarks, OnlyYouLine, PenNameAvatar } from '@/components/penName/MadeUpName';
import {
  isMadeUp, isMadeUpByMe, penNameIdOf, takesPenNameReply, usePenNameMe, voiceInConversation,
} from '@/components/penName/penName';

// The server's own sentence (PEN_NAME_WORDS_ONLY).
const PEN_NAME_WORDS_ONLY = 'A post or reply under a made-up name is words only for now. Take the photo off, or post under your own name.';

interface CommentThreadProps {
  comments: PostComment[];
  /** `postAs: 'pen_name'` or `'business'` (with `businessId` and optional action `attachment`). */
  onAddComment: (input: {
    text: string;
    parentId?: string;
    files?: File[];
    clientRequestId: string;
    postAs?: 'pen_name' | 'business';
    businessId?: string;
    attachment?: api.posts.BusinessReplyAttachmentInput | null;
  }) => Promise<boolean | void>;
  onDeleteComment: (commentId: string, deletedIds: ReadonlySet<string>) => Promise<void>;
  onLikeComment?: (commentId: string) => Promise<void>;
  currentUserId?: string;
  isPosting?: boolean;
  canCompose?: boolean;
  composeDisabledMessage?: string | null;
  /** Shown when there are no comments; null shows nothing (e.g. the load failed). */
  emptyText?: string | null;
  /** What the reply box says while it is empty and no reply is being answered. */
  placeholder?: string;
  /** The thread was opened to reply: the reply box takes the keyboard when it first shows. */
  autoFocus?: boolean;
  /**
   * The post these replies are on: where a made-up name may reply, the reply box offers "Post as", fixed once the person
   * is in the conversation (one voice, as the server keeps it).
   */
  post?: Post | null;
  /** "Post as" shows once the reply box is first focused (the Story Reader's one-line reply field). */
  postAsOnFocus?: boolean;
}

function isImageAttachment(mimeType?: string) {
  return typeof mimeType === 'string' && mimeType.startsWith('image/');
}

/** Max visual indentation depth (comments deeper than this still nest but don't indent further) */
const MAX_INDENT_DEPTH = 4;
/** Number of replies shown by default before "View more" */
const INITIAL_REPLIES_SHOWN = 3;
const COMMENT_IMAGE_TYPES = ['image/jpeg', 'image/png', 'image/gif', 'image/webp', 'image/avif', 'image/heic', 'image/heif'];

const BUSINESS_URL_RE = /(?:https?:\/\/|www\.)/i;
const BUSINESS_MAX_CHARS = 600;

export default function CommentThread({
  comments,
  onAddComment,
  onDeleteComment,
  onLikeComment,
  currentUserId,
  isPosting,
  canCompose = true,
  composeDisabledMessage,
  emptyText = 'No comments yet — start the conversation',
  placeholder = 'Add a comment, emoji, or photo…',
  autoFocus = false,
  post = null,
  postAsOnFocus = false,
}: CommentThreadProps) {
  const router = useRouter();
  const [composerFocused, setComposerFocused] = useState(false);
  // Made-up names: which name this reply carries.
  const penOffered = canCompose && takesPenNameReply(post);
  const penMeQuery = usePenNameMe(penOffered);
  const meQuery = useMe({ enabled: penOffered });
  const penMe = penOffered ? penMeQuery.data : undefined;
  const voice = penOffered ? voiceInConversation(post, comments, currentUserId) : null;
  const [replyAs, setReplyAs] = useState<PostAsValue>('personal');
  const ownPen = penMe?.pen_name ?? null;
  // Wave B1: eligible verified businesses the current user manages that can reply on this post.
  const [businessOptions, setBusinessOptions] = useState<api.posts.BusinessReplyOption[]>([]);
  const [selectedBusinessId, setSelectedBusinessId] = useState<string | null>(null);
  const [businessAttachmentKey, setBusinessAttachmentKey] = useState<string>('');
  const [openingInquiryId, setOpeningInquiryId] = useState<string | null>(null);
  const activeBusinessOption = useMemo(
    () => (selectedBusinessId ? businessOptions.find((o) => o.business_id === selectedBusinessId) || null : null),
    [businessOptions, selectedBusinessId],
  );
  const replyAsBusiness = Boolean(activeBusinessOption);
  // In a conversation the person is in under their made-up name, every reply of theirs carries it.
  const replyAsPen = !replyAsBusiness && (voice === 'pen_name' || (voice == null && replyAs === 'pen_name' && ownPen != null && penMe?.allowed === true));
  const viewerName = meQuery.data?.name || meQuery.data?.firstName || meQuery.data?.username || 'Your name';

  // Most people are on no business's team: only someone who is asks which of their businesses may reply here. Their
  // teams are read once and kept (the side menu's read fills the same copy), not asked for with every post opened.
  const onBusinessTeam = (useQuery({
    queryKey: queryKeys.myBusinesses(),
    queryFn: () => api.businesses.getMyBusinesses(),
    enabled: canCompose && Boolean(currentUserId),
    staleTime: 5 * 60_000,
    retry: false,
  }).data?.businesses?.length ?? 0) > 0;

  useEffect(() => {
    let active = true;
    setBusinessOptions([]);
    setSelectedBusinessId(null);
    setBusinessAttachmentKey('');
    if (!canCompose || !post?.id || !currentUserId || !onBusinessTeam) return undefined;
    void api.posts.getBusinessReplyOptions(post.id)
      .then((res) => {
        if (active) setBusinessOptions(res.options || []);
      })
      .catch(() => {});
    return () => { active = false; };
  }, [canCompose, post?.id, currentUserId, onBusinessTeam]);
  const [newComment, setNewComment] = useState('');
  const [replyTo, setReplyTo] = useState<{ id: string; name: string } | null>(null);
  // Why the chosen business can't send this reply, or null when it can.
  const businessHeld = !activeBusinessOption ? null
    : activeBusinessOption.total_replies_on_post >= 4 ? 'No more replies from your business on this post'
      : replyTo || activeBusinessOption.can_reply ? null
        : activeBusinessOption.already_replied ? 'Already replied. Tap Reply under an answer to follow up.'
          : `All ${activeBusinessOption.weekly_replies.limit} weekly replies used`;
  const [selectedFiles, setSelectedFiles] = useState<File[]>([]);
  const [fileError, setFileError] = useState('');
  const [failedAvatarUrls, setFailedAvatarUrls] = useState<Set<string>>(new Set());
  // Manage blob URLs in an effect so React StrictMode double-renders never create or revoke active URLs mid-render.
  const [previewUrls, setPreviewUrls] = useState<string[]>([]);
  useEffect(() => {
    if (selectedFiles.length === 0) {
      setPreviewUrls([]);
      return undefined;
    }
    const urls = selectedFiles.map((file) => URL.createObjectURL(file));
    setPreviewUrls(urls);
    return () => {
      urls.forEach((url) => URL.revokeObjectURL(url));
    };
  }, [selectedFiles]);
  const [emojiOpen, setEmojiOpen] = useState(false);
  const [expandedThreads, setExpandedThreads] = useState<Set<string>>(new Set());
  /** The reply someone is reporting (its post's own report sheet, with the reply's id). */
  const [reporting, setReporting] = useState<PostComment | null>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const emojiButtonRef = useRef<HTMLButtonElement>(null);

  // Build replies map: parentId -> children[]
  const repliesMap: Record<string, PostComment[]> = {};
  comments
    .filter((c) => c.parent_comment_id)
    .forEach((c) => {
      const pid = c.parent_comment_id!;
      if (!repliesMap[pid]) repliesMap[pid] = [];
      repliesMap[pid].push(c);
    });

  const topLevel = comments.filter((c) => !c.parent_comment_id);

  const toggleExpanded = (commentId: string) => {
    setExpandedThreads((prev) => {
      const next = new Set(prev);
      if (next.has(commentId)) next.delete(commentId);
      else next.add(commentId);
      return next;
    });
  };

  useEffect(() => {
    if (replyTo && inputRef.current) inputRef.current.focus();
  }, [replyTo]);

  // Opened to reply: the box takes the keyboard once, when it first shows.
  useEffect(() => {
    if (autoFocus && canCompose) inputRef.current?.focus();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once, on the thread's first show
  }, []);

  const draftRevision = useRef(0);
  const pendingComment = useRef<{ signature: string; id: string } | null>(null);

  const parseBusinessAttachment = (key: string): api.posts.BusinessReplyAttachmentInput | null => {
    if (!key) return null;
    if (key === 'business_page') return { type: 'business_page' };
    if (key === 'message_quote') return { type: 'message_quote' };
    const [type, id] = key.split(':');
    if (type === 'catalog_item' && id) return { type: 'catalog_item', id };
    if (type === 'plan' && id) return { type: 'plan', plan_id: id };
    if (type === 'booking_link' && id) return { type: 'booking_link', event_type_id: id };
    return null;
  };

  const resetComposer = () => {
    draftRevision.current += 1;
    pendingComment.current = null;
    setNewComment('');
    setReplyTo(null);
    setSelectedFiles([]);
    setFileError('');
    setBusinessAttachmentKey('');
    setEmojiOpen(false);
    if (fileInputRef.current) fileInputRef.current.value = '';
  };

  // Cmd/Ctrl+Enter can fire again before the parent's `isPosting` arrives.
  const submittingRef = useRef(false);

  const handleSubmit = async () => {
    if (!newComment.trim() && selectedFiles.length === 0) return;
    if (isPosting || submittingRef.current) return;
    if (replyAsPen && selectedFiles.length > 0) {
      setFileError(PEN_NAME_WORDS_ONLY);
      return;
    }
    if (replyAsBusiness) {
      if (businessHeld) {
        setFileError(businessHeld);
        return;
      }
      const trimmed = newComment.trim();
      if (!trimmed) {
        setFileError('Write a short reply from your business.');
        return;
      }
      if (trimmed.length > BUSINESS_MAX_CHARS) {
        setFileError(`Business replies must be ${BUSINESS_MAX_CHARS} characters or fewer.`);
        return;
      }
      if (BUSINESS_URL_RE.test(trimmed)) {
        setFileError('Use Attach Action instead of pasting external links.');
        return;
      }
    }
    submittingRef.current = true;
    const submittedRevision = draftRevision.current;
    // Images are uploaded after the comment exists. Changing/removing an image
    // during recovery must keep the command for that same text and reply target.
    const signature = JSON.stringify([currentUserId, selectedBusinessId, newComment.trim(), replyTo?.id, businessAttachmentKey]);
    if (pendingComment.current?.signature !== signature) {
      pendingComment.current = { signature, id: crypto.randomUUID() };
    }
    try {
      const saved = await onAddComment({
        text: newComment.trim(),
        parentId: replyTo?.id,
        files: replyAsBusiness ? [] : selectedFiles,
        clientRequestId: pendingComment.current.id,
        ...(replyAsBusiness && activeBusinessOption
          ? {
              postAs: 'business' as const,
              businessId: activeBusinessOption.business_id,
              attachment: parseBusinessAttachment(businessAttachmentKey),
            }
          : replyAsPen
            ? { postAs: 'pen_name' as const }
            : {}),
      });
      if (saved !== false) {
        pendingComment.current = null;
        if (replyAsBusiness && post?.id) {
          void api.posts.getBusinessReplyOptions(post.id)
            .then((res) => setBusinessOptions(res.options || []))
            .catch(() => {});
        }
        // A reply selection or attachment edit made during Send is a new draft.
        if (submittedRevision === draftRevision.current) resetComposer();
      }
    } catch {
      // The caller reports the error. Keep the unsent draft available to retry.
    } finally {
      submittingRef.current = false;
    }
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
      e.preventDefault();
      handleSubmit();
    }
    if (e.key === 'Escape') {
      resetComposer();
    }
  };

  const handleFilePick = (event: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(event.target.files || []);
    event.target.value = '';
    if (files.length === 0) return;
    if (selectedFiles.length + files.length > 4) {
      setFileError('Choose up to 4 images per comment. Your existing attachments are kept.');
      return;
    }
    if (files.some((file) => !COMMENT_IMAGE_TYPES.includes(file.type))) {
      setFileError('Choose a supported photo: JPEG, PNG, GIF, WebP, AVIF, HEIC or HEIF.');
      return;
    }
    if (files.some((file) => file.size === 0 || file.size > 10 * 1024 * 1024)) {
      setFileError('Images must not be empty and can be up to 10 MB each.');
      return;
    }

    setFileError('');
    draftRevision.current += 1;
    setSelectedFiles((prev) => [...prev, ...files]);
  };

  const handleRemoveFile = (index: number) => {
    setFileError('');
    draftRevision.current += 1;
    setSelectedFiles((prev) => prev.filter((_, idx) => idx !== index));
    if (fileInputRef.current && selectedFiles.length <= 1) {
      fileInputRef.current.value = '';
    }
  };

  const handleEmojiSelect = (emoji: string) => {
    draftRevision.current += 1;
    setNewComment((prev) => `${prev}${emoji}`);
    setEmojiOpen(false);
    inputRef.current?.focus();
  };

  const reportReply = async (reason: string, details?: string) => {
    if (!reporting) return;
    try {
      await api.posts.reportComment(reporting.post_id, reporting.id, {
        reason: reason as 'spam' | 'harassment' | 'inappropriate' | 'misinformation' | 'safety' | 'other',
        details,
      });
      toast.success("Reply reported — we'll review it");
    } catch (err) {
      toast.error('Failed to report reply');
      throw err;
    }
  };

  const renderComment = (comment: PostComment, depth = 0) => {
    const isBusinessComment = comment.author?.kind === 'business' || comment.identity_context_type === 'business';
    // P0.4: read from the new identity shape only (displayName / handle).
    const authorName = isBusinessComment
      ? (comment.author?.name || comment.author?.displayName || 'Verified business')
      : (comment.author?.displayName || chosenUsername(comment.author?.handle) || 'Someone nearby');
    const authorInitial = authorName[0]?.toUpperCase() || '?';
    const avatarUrl = comment.author?.avatar_url || comment.author?.avatarUrl;
    // Wave F: a visit from a business's Pulse reply says so (?source=pulse_reply).
    const businessHref = isBusinessComment
      ? (() => {
        const href = comment.author?.href || (comment.author?.username ? `/b/${comment.author.username}` : null);
        return href ? withPageSource(href, 'pulse_reply') : null;
      })()
      : null;
    const isOwn = comment.user_id === currentUserId || comment.can_delete === true;
    // Under a made-up name: the drawn picture and the name open the small card; the writer reads "(you)".
    const madeUp = isMadeUp(comment);
    const madeUpByMe = madeUp && (isOwn || isMadeUpByMe(comment));
    const penNameId = penNameIdOf(comment);
    const replies = repliesMap[comment.id] || [];
    const imageAttachments = (comment.attachments || []).filter((attachment) => isImageAttachment(attachment.mime_type));
    const fileAttachments = (comment.attachments || []).filter((attachment) => !isImageAttachment(attachment.mime_type));
    const businessAttachment = comment.attachment || null;

    // Visual indentation capped at MAX_INDENT_DEPTH
    const indentLevel = Math.min(depth, MAX_INDENT_DEPTH);
    const marginClass = depth > 0 && depth <= MAX_INDENT_DEPTH ? 'ml-8' : '';

    // Collapse/expand for threads with many replies
    const isExpanded = expandedThreads.has(comment.id);
    const visibleReplies = replies.length <= INITIAL_REPLIES_SHOWN || isExpanded
      ? replies
      : replies.slice(0, INITIAL_REPLIES_SHOWN);
    const hiddenCount = replies.length - INITIAL_REPLIES_SHOWN;

    return (
      <div key={comment.id} className={marginClass}>
        {/* Thread connector line for nested comments */}
        <div className={`flex gap-2.5 group py-2 ${depth > 0 ? 'border-l-2 border-app pl-3' : ''}`}>
          {/* P0.4: comment.author is always a serializer output now (handle / */}
          {/* displayName / avatarUrl). Legacy username / profile_picture_url */}
          {/* aliases are gone. */}
          {/* The photo opens the page the name links to. */}
          {madeUp ? (
            <MadeUpAuthorPicture penNameId={penNameId} name={authorName} url={avatarUrl} size={28} className="self-start mt-0.5" />
          ) : (
          <UserAvatarLink
            href={isBusinessComment
              ? businessHref
              : comment.author?.type === 'persona'
                ? comment.author.href || null
                : comment.author?.id && comment.author.handle ? `/${comment.author.handle}` : null}
            className="self-start"
          >
            {avatarUrl && !failedAvatarUrls.has(avatarUrl) ? (
              <Image
                src={avatarUrl}
                alt={authorName}
                className={`w-7 h-7 rounded-full object-cover flex-shrink-0 mt-0.5 ${isBusinessComment ? 'ring-2 ring-violet-500/70' : ''}`}
                width={28}
                height={28}
                sizes="28px"
                quality={75}
                onError={() => setFailedAvatarUrls((previous) => new Set(previous).add(avatarUrl))}
              />
            ) : (
              <div className={`w-7 h-7 rounded-full flex items-center justify-center text-[10px] font-semibold flex-shrink-0 mt-0.5 ${isBusinessComment ? 'bg-violet-100 text-violet-700 ring-2 ring-violet-500/50' : 'bg-surface-muted text-app-muted'}`}>
                {authorInitial}
              </div>
            )}
          </UserAvatarLink>
          )}

          <div className="flex-1 min-w-0">
            <div className={`rounded-xl px-3 py-2 border ${isBusinessComment ? 'bg-violet-50/40 dark:bg-violet-950/20 border-violet-200/80 dark:border-violet-800/60' : 'bg-surface-muted border-app'}`}>
              {madeUp ? (
                <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                  <MadeUpAuthorName penNameId={penNameId} name={authorName} isYou={madeUpByMe} className="text-xs font-semibold text-app" />
                  <MadeUpNameMarks badges={comment.author?.badges} />
                  {madeUpByMe && <OnlyYouLine />}
                </div>
              ) : isBusinessComment ? (
                <div className="flex flex-wrap items-center gap-1.5">
                  {businessHref ? (
                    <Link href={businessHref} className="inline-flex items-center gap-1 text-xs font-semibold text-app hover:underline">
                      {authorName}
                      {comment.author?.verified && <BadgeCheck className="h-3.5 w-3.5 text-violet-600 shrink-0" aria-label="Verified business" />}
                    </Link>
                  ) : (
                    <span className="inline-flex items-center gap-1 text-xs font-semibold text-app">
                      {authorName}
                      {comment.author?.verified && <BadgeCheck className="h-3.5 w-3.5 text-violet-600 shrink-0" aria-label="Verified business" />}
                    </span>
                  )}
                  <span className="inline-flex items-center gap-1 rounded-full bg-violet-100/90 dark:bg-violet-900/50 px-2 py-0.5 text-[10px] font-semibold text-violet-700 dark:text-violet-300">
                    {comment.author?.verified ? 'Verified business' : 'Business'}
                  </span>
                </div>
              ) : comment.author?.type === 'persona' && comment.author.href ? (
                <a href={comment.author.href} className="text-xs font-semibold text-app hover:underline">{authorName}</a>
              ) : comment.author?.id && comment.author.handle ? (
                <UserIdentityLink
                  userId={comment.author?.id || comment.user_id}
                  username={comment.author.handle}
                  displayName={authorName}
                  avatarUrl={comment.author?.avatarUrl || null}
                  city={comment.author?.locality?.city || null}
                  state={comment.author?.locality?.state || null}
                  textClassName="text-xs font-semibold text-app hover:underline"
                />
              ) : (
                <span className="text-xs font-semibold text-app">{authorName}</span>
              )}
              <p className="text-sm text-app leading-relaxed mt-0.5 whitespace-pre-wrap break-words">
                <PostLinkContent content={comment.comment} />
              </p>

              {businessAttachment && (
                <div className="mt-2">
                  {businessAttachment.status !== 'active' ? (
                    <span className="inline-flex items-center gap-1.5 rounded-lg border border-app bg-surface px-2.5 py-1.5 text-xs text-app-muted opacity-70">
                      <Link2 className="h-3.5 w-3.5 shrink-0" />
                      <span>{businessAttachment.label}</span>
                      <span className="text-[10px] font-semibold uppercase">· Ended</span>
                    </span>
                  ) : businessAttachment.type === 'message_quote' && businessAttachment.business_id ? (
                    <button
                      type="button"
                      disabled={openingInquiryId === comment.id}
                      onClick={async () => {
                        setOpeningInquiryId(comment.id);
                        try {
                          const started = await api.businesses.startBusinessInquiry(
                            businessAttachment.business_id!,
                            post?.title ? `Quote inquiry: ${post.title}` : 'Quote inquiry from Pulse',
                            'pulse_reply',
                          );
                          router.push(chatFromHere(`/app/chat/${encodeURIComponent(started.roomId)}`));
                        } catch {
                          toast.error("Couldn't open chat with this business");
                        } finally {
                          setOpeningInquiryId(null);
                        }
                      }}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-violet-300 dark:border-violet-700 bg-surface px-2.5 py-1.5 text-xs font-semibold text-violet-700 dark:text-violet-300 hover:bg-violet-50 dark:hover:bg-violet-950/40 transition disabled:opacity-50"
                    >
                      <MessageSquare className="h-3.5 w-3.5 shrink-0" />
                      <span>{openingInquiryId === comment.id ? 'Opening chat…' : businessAttachment.label}</span>
                      <ArrowUpRight className="h-3.5 w-3.5 shrink-0" />
                    </button>
                  ) : businessAttachment.href ? (
                    <Link
                      // The app's own plan page: the server's link is the one shared with people outside the app.
                      href={businessAttachment.type === 'plan' && businessAttachment.plan_id ? `/app/plans/${businessAttachment.plan_id}` : businessAttachment.href}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-violet-300 dark:border-violet-700 bg-surface px-2.5 py-1.5 text-xs font-semibold text-violet-700 dark:text-violet-300 hover:bg-violet-50 dark:hover:bg-violet-950/40 transition"
                    >
                      <Building2 className="h-3.5 w-3.5 shrink-0" />
                      <span>{businessAttachment.label}</span>
                      <ArrowUpRight className="h-3.5 w-3.5 shrink-0" />
                    </Link>
                  ) : null}
                </div>
              )}

              {imageAttachments.length > 0 && (
                <div className={`mt-2 grid gap-2 ${imageAttachments.length === 1 ? 'grid-cols-1' : 'grid-cols-2'}`}>
                  {imageAttachments.map((attachment) => (
                    <a
                      key={attachment.id}
                      href={attachment.file_url}
                      target="_blank"
                      rel="noreferrer"
                      className="block overflow-hidden rounded-xl border border-app bg-surface"
                    >
                      <FeedMediaImage
                        src={attachment.file_url}
                        alt={attachment.original_filename}
                        className={imageAttachments.length === 1
                          ? 'max-h-[26rem] w-full rounded-xl object-contain bg-surface'
                          : 'h-40 w-full object-cover'}
                        loading="lazy"
                      />
                    </a>
                  ))}
                </div>
              )}

              {fileAttachments.length > 0 && (
                <div className="mt-2 space-y-1.5">
                  {fileAttachments.map((attachment) => (
                    <a
                      key={attachment.id}
                      href={attachment.file_url}
                      target="_blank"
                      rel="noreferrer"
                      className="flex items-center gap-2 rounded-lg border border-app bg-surface px-2.5 py-2 text-xs text-app hover-bg-app transition"
                    >
                      <span className="inline-flex h-6 w-6 items-center justify-center rounded-md bg-primary-50 text-primary-700">📎</span>
                      <span className="truncate">{attachment.original_filename}</span>
                    </a>
                  ))}
                </div>
              )}
            </div>

            <div className="flex items-center gap-3 mt-1 px-1">
              <span className="text-[10px] text-app-muted">{timeAgo(comment.created_at)}</span>
              {comment.is_edited && (
                <span className="text-[10px] text-app-muted italic">edited</span>
              )}
              <button
                type="button"
                aria-label="Like comment"
                aria-pressed={!!comment.userHasLiked}
                onClick={() => onLikeComment?.(comment.id)}
                className={`flex items-center gap-1 text-[11px] font-semibold transition px-1 py-0.5 -mx-1 rounded-md ${
                  comment.userHasLiked ? 'text-red-500' : 'text-app-muted hover:text-red-400'
                }`}
              >
                <Heart className={`h-3.5 w-3.5 ${comment.userHasLiked ? 'fill-current' : ''}`} />
                {(comment.like_count || 0) > 0 && <span>{comment.like_count}</span>}
              </button>
              {canCompose && (
                <button
                  onClick={() => { draftRevision.current += 1; setReplyTo({ id: comment.id, name: authorName }); }}
                  className="text-[10px] font-semibold text-app-muted hover:text-primary-600 transition"
                >
                  Reply
                </button>
              )}
              {/* Someone else's reply, under any name: the post's own report sheet. */}
              {!isOwn && currentUserId && (
                <button
                  type="button"
                  onClick={() => setReporting(comment)}
                  className="text-[10px] font-semibold text-app-muted hover:text-red-500 transition"
                >
                  Report
                </button>
              )}
              {isOwn && (
                <button
                  onClick={async () => {
                    const yes = await confirmStore.open({
                      title: 'Delete this comment?',
                      confirmLabel: 'Delete',
                      variant: 'destructive',
                    });
                    if (!yes) return;
                    // The existing parent foreign key cascades through replies.
                    const deletedIds = new Set<string>();
                    const pending = [comment.id];
                    while (pending.length > 0) {
                      const id = pending.pop()!;
                      if (deletedIds.has(id)) continue;
                      deletedIds.add(id);
                      pending.push(...(repliesMap[id] || []).map((reply) => reply.id));
                    }
                    void onDeleteComment(comment.id, deletedIds);
                  }}
                  className="text-[10px] font-semibold text-red-400 hover:text-red-500 transition"
                >
                  Delete
                </button>
              )}
            </div>
          </div>
        </div>

        {/* Render visible replies recursively */}
        {visibleReplies.map((r) => renderComment(r, depth + 1))}

        {/* "View more replies" toggle */}
        {hiddenCount > 0 && !isExpanded && (
          <div className={indentLevel > 0 ? 'ml-8' : ''}>
            <button
              onClick={() => toggleExpanded(comment.id)}
              className="flex items-center gap-1.5 ml-3 py-1.5 text-[11px] font-semibold text-primary-600 hover:text-primary-700 transition"
            >
              <ChevronDown className="h-3 w-3" />
              View {hiddenCount} more {hiddenCount === 1 ? 'reply' : 'replies'}
            </button>
          </div>
        )}

        {/* Collapse button when expanded */}
        {hiddenCount > 0 && isExpanded && (
          <div className={indentLevel > 0 ? 'ml-8' : ''}>
            <button
              onClick={() => toggleExpanded(comment.id)}
              className="flex items-center gap-1.5 ml-3 py-1.5 text-[11px] font-semibold text-app-muted hover:text-app transition"
            >
              <ChevronUp className="h-3 w-3" />
              Hide replies
            </button>
          </div>
        )}
      </div>
    );
  };

  return (
    <div>
      <ReportModal
        open={reporting !== null}
        onClose={() => setReporting(null)}
        onSubmit={reportReply}
        entityType="reply"
      />
      {comments.length === 0 ? (
        emptyText ? (
          <div className="text-center py-6">
            <p className="text-xs text-app-muted">{emptyText}</p>
          </div>
        ) : null
      ) : (
        <div className="divide-y divide-app">
          {topLevel.map((c) => renderComment(c, 0))}
        </div>
      )}

      <div className="sticky bottom-0 bg-surface border-t border-app px-3 py-3 mt-2" onFocus={postAsOnFocus ? () => setComposerFocused(true) : undefined}>
        {!canCompose ? (
          <div className="rounded-2xl border border-amber-200 bg-amber-50 px-3 py-3 text-sm text-amber-800">
            {composeDisabledMessage || 'You can read comments here, but commenting is disabled in this context.'}
          </div>
        ) : (
          <>
            {businessOptions.length > 0 && (
              <div className="mb-2 flex flex-wrap items-center gap-1.5" data-testid="replyBusinessSwitcher">
                <span className="text-[11px] font-medium text-app-muted">Reply as:</span>
                <button
                  type="button"
                  onClick={() => { setSelectedBusinessId(null); setBusinessAttachmentKey(''); setFileError(''); }}
                  className={`rounded-full px-2.5 py-1 text-xs font-medium border transition ${
                    !selectedBusinessId
                      ? 'border-primary-600 bg-primary-50 text-primary-700 dark:bg-primary-950/40 dark:text-primary-300'
                      : 'border-app bg-surface text-app-muted hover:text-app'
                  }`}
                >
                  Personal
                </button>
                {businessOptions.map((opt) => {
                  const selected = selectedBusinessId === opt.business_id;
                  return (
                    <button
                      key={opt.business_id}
                      type="button"
                      onClick={() => {
                        setSelectedBusinessId(opt.business_id);
                        setSelectedFiles([]);
                        setFileError('');
                      }}
                      className={`inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-xs font-medium border transition ${
                        selected
                          ? 'border-violet-600 bg-violet-50 text-violet-700 dark:bg-violet-950/50 dark:text-violet-300'
                          : 'border-app bg-surface text-app-muted hover:text-app'
                      }`}
                    >
                      <Building2 className="h-3 w-3" />
                      <span>{opt.name}</span>
                      <BadgeCheck className="h-3 w-3 text-violet-600" />
                    </button>
                  );
                })}
              </div>
            )}
            {replyAsBusiness && activeBusinessOption && (
              <div className="mb-2 rounded-xl border border-violet-200 dark:border-violet-800 bg-violet-50/70 dark:bg-violet-950/30 px-3 py-2 text-xs">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-semibold text-violet-800 dark:text-violet-200 inline-flex items-center gap-1">
                    <BadgeCheck className="h-3.5 w-3.5 text-violet-600" />
                    Replying as {activeBusinessOption.name}
                  </span>
                  <span className="text-[11px] text-violet-700 dark:text-violet-300">
                    {businessHeld ? businessHeld : activeBusinessOption.reply_basis === 'organic_match'
                      ? `${activeBusinessOption.weekly_replies.remaining} of ${activeBusinessOption.weekly_replies.limit} weekly replies left`
                      : activeBusinessOption.reply_basis === 'mention'
                        ? 'Direct mention · unlimited'
                        : activeBusinessOption.reply_basis === 'place_tag'
                          ? 'Tagged place · unlimited'
                          : 'Thread follow-up · unlimited'}
                  </span>
                </div>
                <div className="mt-1.5 flex flex-wrap items-center gap-2">
                  <label className="text-[11px] text-app-muted" htmlFor="business-reply-attachment">Attach action:</label>
                  <select
                    id="business-reply-attachment"
                    value={businessAttachmentKey}
                    onChange={(e) => setBusinessAttachmentKey(e.target.value)}
                    className="rounded-lg border border-app bg-surface px-2 py-1 text-xs text-app"
                  >
                    <option value="">None</option>
                    <option value="message_quote">Message for a quote</option>
                    <option value="business_page">View business page</option>
                    {activeBusinessOption.attachment_choices.catalog_items.map((item) => (
                      <option key={item.id} value={`catalog_item:${item.id}`}>Item: {item.label}</option>
                    ))}
                    {activeBusinessOption.attachment_choices.plans.map((plan) => (
                      <option key={plan.plan_id} value={`plan:${plan.plan_id}`}>Plan: {plan.title}</option>
                    ))}
                    {activeBusinessOption.attachment_choices.booking_links.map((et) => (
                      <option key={et.event_type_id} value={`booking_link:${et.event_type_id}`}>Book: {et.name}</option>
                    ))}
                  </select>
                </div>
              </div>
            )}
            {penOffered && !replyAsBusiness && penMe && voice == null && (!postAsOnFocus || composerFocused || replyAsPen) && (
              <div className="mb-2">
                <PostAsChoice
                  compact
                  testId="replyPostAs"
                  ownName={viewerName}
                  me={penMe}
                  value={replyAsPen ? 'pen_name' : 'personal'}
                  onChange={(value) => { draftRevision.current += 1; setReplyAs(value); setFileError(''); }}
                />
              </div>
            )}
            {replyAsPen && ownPen && (
              <div data-testid="replyPostingAs" className="mb-2 flex items-center gap-2 rounded-lg bg-slate-800 px-2.5 py-1.5 text-xs font-semibold text-white dark:bg-slate-700">
                <PenNameAvatar url={ownPen.avatar_url} name={ownPen.name} size={20} />
                <span className="truncate">Posting as {ownPen.name}</span>
              </div>
            )}
            {replyTo && (
              <div className="mb-2 flex items-center gap-2 rounded-lg border border-app bg-surface-muted px-2.5 py-1.5 text-[10px] text-app-muted">
                <span>Replying to <strong>{replyTo.name}</strong></span>
                <button type="button" aria-label="Cancel reply" onClick={() => { draftRevision.current += 1; setReplyTo(null); }} className="ml-auto text-app-muted hover:text-app">
                  <X className="h-3 w-3" />
                </button>
              </div>
            )}

            {selectedFiles.length > 0 && (
              <div className="mb-2 flex gap-2 overflow-x-auto pb-1">
                {selectedFiles.map((file, idx) => (
                  <div
                    key={`${file.name}-${idx}`}
                    className="relative h-16 w-16 shrink-0 overflow-hidden rounded-xl border border-app bg-surface-muted"
                  >
                    {/* unoptimized: local blob URL */}
                    {previewUrls[idx] ? (
                      <Image
                        src={previewUrls[idx] as string}
                        alt={file.name}
                        fill
                        unoptimized
                        className="object-cover"
                        sizes="64px"
                      />
                    ) : (
                      <div className="h-full w-full animate-pulse bg-app-border-subtle" aria-hidden />
                    )}
                    <button
                      type="button"
                      aria-label={`Remove ${file.name}`}
                      onClick={() => handleRemoveFile(idx)}
                      className="absolute right-1 top-1 inline-flex h-5 w-5 items-center justify-center rounded-full bg-black/70 text-white"
                    >
                      <X className="h-3 w-3" />
                    </button>
                  </div>
                ))}
              </div>
            )}

            {fileError && <p role="alert" className="mb-2 text-xs text-red-600">{fileError}</p>}

            <div className="rounded-2xl border border-app bg-surface-muted p-2">
              <textarea
                ref={inputRef}
                value={newComment}
                onChange={(e) => { draftRevision.current += 1; setNewComment(e.target.value); }}
                onKeyDown={handleKeyDown}
                placeholder={replyTo ? `Reply to ${replyTo.name}…` : activeBusinessOption ? `Reply as ${activeBusinessOption.name}…` : replyAsPen && placeholder.includes('photo') ? 'Add a comment…' : placeholder}
                className="min-h-[72px] w-full resize-none bg-transparent px-2 py-1 text-sm text-app outline-none placeholder:text-app-muted"
                disabled={isPosting}
                spellCheck
                autoCorrect="on"
                autoCapitalize="sentences"
              />

              <div className="flex items-center gap-2 px-1 pt-1">
                <div className="relative">
                  <button
                    ref={emojiButtonRef}
                    onClick={() => setEmojiOpen((open) => !open)}
                    type="button"
                    className="inline-flex h-9 w-9 items-center justify-center rounded-xl text-app-muted hover-bg-app transition"
                    title="Add emoji"
                  >
                    <Smile className="h-4 w-4" />
                  </button>
                  <EmojiPickerPopover
                    isOpen={emojiOpen}
                    onClose={() => setEmojiOpen(false)}
                    onSelect={handleEmojiSelect}
                    anchorRef={emojiButtonRef}
                  />
                </div>

                {!replyAsPen && !replyAsBusiness && (
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  disabled={selectedFiles.length >= 4}
                  className="inline-flex h-9 w-9 items-center justify-center rounded-xl text-app-muted hover-bg-app transition disabled:opacity-40"
                  title="Attach image"
                >
                  <ImagePlus className="h-4 w-4" />
                </button>
                )}
                <input
                  ref={fileInputRef}
                  type="file"
                  accept={COMMENT_IMAGE_TYPES.join(',')}
                  multiple
                  className="hidden"
                  onChange={handleFilePick}
                />

                <span className="text-[11px] text-app-muted">
                  {replyAsBusiness
                    ? `${newComment.trim().length}/${BUSINESS_MAX_CHARS} · No external URLs`
                    : selectedFiles.length > 0 ? `${selectedFiles.length}/4 images selected` : replyAsPen ? 'Words only' : 'Ctrl/Cmd + Enter to send'}
                </span>

                <button
                  onClick={resetComposer}
                  type="button"
                  className="ml-auto rounded-xl px-3 py-2 text-xs font-medium text-app-muted hover-bg-app transition"
                >
                  Clear
                </button>
                <button
                  onClick={() => void handleSubmit()}
                  disabled={(!newComment.trim() && selectedFiles.length === 0) || isPosting || Boolean(businessHeld)}
                  className="rounded-xl bg-primary-600 px-3 py-2 text-xs font-semibold text-white transition hover:bg-primary-700 disabled:cursor-not-allowed disabled:opacity-40"
                >
                  {isPosting ? 'Sending…' : 'Send'}
                </button>
              </div>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
