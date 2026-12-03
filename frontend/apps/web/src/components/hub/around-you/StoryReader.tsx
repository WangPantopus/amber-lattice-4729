'use client';

// The Story Reader (Around you Magazine, 2026-12-02): one story of Today → Around you on the reader's paper. It opens
// at once from the card it was tapped on, reads the story (its brief, timeline and sources), and while the brief is
// still being written asks the server to hold the answer until it is (`wait`), showing the sources meanwhile; a brief
// that can't be written leaves the original reporting. Its post carries the conversation (Locals talking), saves and
// reposts. Prev / Next follow the list it was opened from; on a phone a sideways swipe does the same.
import { useEffect, useMemo, useRef, useState, type RefObject } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, Bookmark, BookmarkCheck, ChevronLeft, ChevronRight, MoreHorizontal, Share2 } from 'lucide-react';
import * as api from '@pantopus/api';
import type { StoryCard, StoryDetail, StorySource, SourceFeedbackReason, StoryTopicId } from '@pantopus/api';
import { buildCanonicalShareUrlForPost } from '@pantopus/utils';
import ProfileMenu from '@/components/profile/public/ProfileMenu';
import ReportModal from '@/components/ui/ReportModal';
import { toast } from '@/components/ui/toast-store';
import { SAVED_POSTS_PATH, SAVED_TOAST, UNSAVED_TOAST } from '@/components/feed/feedToasts';
import { usePostDetail } from '@/hooks/usePostDetail';
import { aroundStoryKey, aroundStoryQuery, patchAroundYouStoryEverywhere, takeAskedStory } from '@/lib/aroundYou';
import StoryArticle from './StoryArticle';
import StoryLocals, { usePatchStoryPost } from './StoryLocals';
import { PAPERS, SIZES, useReaderSettings } from './readerSettings';
import './aroundYou.css';

/** One step of Prev / Next. */
export interface StoryStep { id: string; headline: string; card?: StoryCard | null }

const MUTABLE_FALLBACK = new Set(['politics', 'crime', 'sports']);

/** The Aa band: paper and text size. Escape closes it, giving the focus back to its Aa button (`trigger`). */
export function ReaderControls({ onClose, trigger }: { onClose: () => void; trigger?: RefObject<HTMLElement | null> }) {
  const { paper, size, setPaper, setSize } = useReaderSettings();
  const ref = useRef<HTMLDivElement>(null);
  const close = useRef(onClose);
  close.current = onClose;
  useEffect(() => {
    ref.current?.querySelector<HTMLButtonElement>('button[aria-pressed="true"]')?.focus({ preventScroll: true });
  }, []);
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      event.stopPropagation();
      const inside = ref.current?.contains(document.activeElement) ?? false;
      close.current();
      if (inside) trigger?.current?.focus({ preventScroll: true });
    };
    document.addEventListener('keydown', onKey, true);
    return () => document.removeEventListener('keydown', onKey, true);
  }, [trigger]);
  const swatch: Record<string, string> = {
    light: 'bg-white text-gray-900 border-gray-300',
    sepia: 'bg-[#FAF6EE] text-[#231D15] border-[#D6C7AE]',
    dark: 'bg-[#0F1724] text-slate-100 border-slate-600',
  };
  return (
    <div
      ref={ref}
      role="group"
      aria-label="Reading settings"
      className="flex flex-wrap items-center justify-between gap-3 border-b border-[var(--p-border)] bg-[var(--p-surface-raised)] px-4 py-3 text-xs"
      data-testid="storyReaderControls"
    >
      <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="Paper">
        <span className="font-semibold text-[var(--p-ink-sec)]">Paper:</span>
        {PAPERS.map((option) => (
          <button
            key={option.id}
            type="button"
            onClick={() => setPaper(option.id)}
            aria-pressed={paper === option.id}
            data-testid={`storyPaper_${option.id}`}
            className={`h-8 rounded-lg border px-2.5 font-semibold ${swatch[option.id]} ${
              paper === option.id ? 'ring-2 ring-sky-600 ring-offset-1 ring-offset-[var(--p-surface-raised)]' : ''
            }`}
          >
            {option.label}
          </button>
        ))}
      </div>
      <div className="flex items-center gap-1.5" role="group" aria-label="Text size">
        <span className="font-semibold text-[var(--p-ink-sec)]">Size:</span>
        {SIZES.map((option) => (
          <button
            key={option.px}
            type="button"
            onClick={() => setSize(option.px)}
            aria-pressed={size === option.px}
            aria-label={option.name}
            data-testid={`storySize_${option.label}`}
            className={`h-8 w-8 rounded-lg border font-bold text-[var(--p-ink)] ${
              size === option.px ? 'border-[var(--p-primary-fill)] bg-[var(--p-primary-tint)]' : 'border-[var(--p-border)] bg-[var(--p-surface)]'
            }`}
          >
            {option.label}
          </button>
        ))}
      </div>
    </div>
  );
}

const CHROME_BUTTON = 'inline-flex h-8 items-center gap-1 rounded-lg border border-[var(--p-border)] px-2.5 text-xs font-semibold text-[var(--p-ink-sec)] transition hover:bg-[var(--p-surface-raised)] disabled:opacity-50';

function ChromeButton({ children, className = '', ...props }: React.ComponentProps<'button'>) {
  return (
    <button type="button" {...props} className={`${CHROME_BUTTON} ${className}`}>
      {children}
    </button>
  );
}

/**
 * The story's own ⋯: mute its topic (when it may be muted) and report it. The app's small menu (arrow keys; Escape,
 * Tab, a choice or a click elsewhere close it and give the focus back to ⋯), drawn on the reader's paper.
 */
function MoreMenu({ topicLabel, mutable, onMute, onReport }: {
  topicLabel: string;
  mutable: boolean;
  onMute: () => void;
  onReport: () => void;
}) {
  return (
    <ProfileMenu
      ariaLabel="More"
      menuLabel="Story options"
      trigger={<MoreHorizontal className="h-4 w-4" aria-hidden="true" />}
      triggerClassName={`${CHROME_BUTTON} px-2`}
      items={[
        ...(mutable ? [{ key: 'mute', label: `Mute ${topicLabel}`, onSelect: onMute }] : []),
        { key: 'report', label: 'Report story', onSelect: onReport },
      ]}
    />
  );
}

/** "Next: <headline>…" cut at a word near 42 characters. */
function shortHeadline(headline: string, max = 42): string {
  if (headline.length <= max) return headline;
  const cut = headline.slice(0, max);
  return `${cut.slice(0, Math.max(cut.lastIndexOf(' '), 24)).trimEnd()}…`;
}

export interface StoryReaderProps {
  storyId: string;
  account: string | null;
  /** The card it was opened from: shown at once, and the only place the distance is known. */
  card: StoryCard | null;
  /** Prev and Next in the list it was opened from. */
  prev: StoryStep | null;
  next: StoryStep | null;
  /** Whether it was opened from a list; a link uses the server's own neighbours instead. */
  inList?: boolean;
  onOpenStory: (step: StoryStep) => void;
  /** "← Edition" (a phone's page); absent in the two-pane reader, whose list stays beside it. */
  onBack?: () => void;
  /** The back button's word: "Edition", or "Today" for a story opened on its own. */
  backLabel?: string;
  /** 'pane': the reader scrolls inside its own column; 'page': the window scrolls. */
  layout: 'pane' | 'page';
  now: number | null;
  currentUserId?: string;
  /** Mutes a topic (and goes back to the edition). */
  onMuteTopic?: (topic: StoryTopicId, label: string) => void;
  mutableTopics?: ReadonlySet<string>;
}

export default function StoryReader({
  storyId, account, card, prev, next, inList = false, onOpenStory, onBack, backLabel = 'Edition', layout, now, currentUserId,
  onMuteTopic, mutableTopics,
}: StoryReaderProps) {
  const queryClient = useQueryClient();
  const { paper, attribute, size } = useReaderSettings();
  const [controlsOpen, setControlsOpen] = useState(false);
  const [reportOpen, setReportOpen] = useState(false);
  const scrollRef = useRef<HTMLDivElement>(null);
  const aaRef = useRef<HTMLButtonElement>(null);

  // The story; then, while its brief is being written, the same read held by the server until it is.
  const detail = useQuery<StoryDetail>({ ...aroundStoryQuery(account, storyId) });
  const status = detail.data?.story.brief_status ?? card?.brief_status ?? null;
  const writing = status === 'pending' || status === 'generating';
  const [waits, setWaits] = useState(0);
  const waited = useQuery<StoryDetail>({
    queryKey: [...aroundStoryKey(account, storyId), 'wait', waits],
    queryFn: () => api.aroundYou.getStory(storyId, { wait: true }),
    enabled: Boolean(detail.data) && writing && waits < 3,
    staleTime: Infinity,
    gcTime: 0,
    retry: 1,
  });
  useEffect(() => {
    const answer = waited.data;
    if (!answer) return;
    queryClient.setQueryData(aroundStoryKey(account, storyId), answer);
    const done = answer.story.brief_status;
    if (done === 'ready' || done === 'failed') {
      patchAroundYouStoryEverywhere(queryClient, storyId, { brief_status: done, read_minutes: answer.brief?.read_minutes ?? answer.story.read_minutes });
    } else {
      // Still being written after the server's 20 s: ask again (three times in all, then say so).
      setWaits((count) => count + 1);
    }
  }, [waited.data, queryClient, account, storyId]);
  useEffect(() => { setWaits(0); }, [storyId]);
  const gaveUp = writing && (waits >= 3 || waited.isError);

  const data = detail.data;
  const story = data?.story ?? card;
  const brief = data?.brief ?? null;
  const sources: StorySource[] = data?.sources ?? [];

  // The post: the kept copy (shared with the feed and the post page), the card's until it's read.
  const postId = story?.post_id ?? null;
  const conversation = usePostDetail(postId, { enabled: Boolean(postId), seed: story?.post ?? card?.post ?? null });
  const post = conversation.post ?? story?.post ?? null;
  const patchPost = usePatchStoryPost();

  // A new story starts at its top.
  useEffect(() => {
    setControlsOpen(false);
    if (layout === 'pane') scrollRef.current?.scrollTo({ top: 0 });
    else window.scrollTo({ top: 0 });
  }, [storyId, layout]);

  // A story the person opened (a row, a brief, Prev / Next) or one the reader moved to (Back and Forward between
  // stories) takes the focus to its headline once it is drawn, so keyboard and screen reader users land on what they
  // asked for. A story reached by its address alone keeps the page's own start.
  const shownStory = useRef<string | null>(null);
  const headlineReady = (data?.story ?? card)?.id === storyId;
  useEffect(() => {
    if (!headlineReady) return;
    const previous = shownStory.current;
    shownStory.current = storyId;
    const asked = takeAskedStory(storyId);
    if (!asked && (previous === null || previous === storyId)) return;
    document.getElementById(`aym-headline-${storyId}`)?.focus({ preventScroll: true });
  }, [storyId, headlineReady]);

  // A phone's sideways swipe moves to the next or previous story.
  const touch = useRef<{ x: number; y: number; t: number } | null>(null);
  const onTouchStart = (event: React.TouchEvent) => {
    const point = event.touches[0];
    touch.current = point ? { x: point.clientX, y: point.clientY, t: Date.now() } : null;
  };
  const onTouchEnd = (event: React.TouchEvent) => {
    const start = touch.current;
    touch.current = null;
    const point = event.changedTouches[0];
    if (!start || !point || layout !== 'page') return;
    const dx = point.clientX - start.x;
    const dy = point.clientY - start.y;
    if (Math.abs(dx) < 70 || Math.abs(dx) < Math.abs(dy) * 1.8 || Date.now() - start.t > 700) return;
    if ((event.target as HTMLElement).closest('.leaflet-container, [data-no-swipe], input, textarea')) return;
    const step = dx < 0 ? nextStep : prevStep;
    if (step) onOpenStory(step);
  };

  const prevStep = inList ? prev : (data?.prev_story ? { id: data.prev_story.id, headline: data.prev_story.headline } : null);
  const nextStep = inList ? next : (data?.next_story ? { id: data.next_story.id, headline: data.next_story.headline } : null);

  const saved = Boolean(post?.userHasSaved);
  const saving = useRef(false);
  const toggleSave = async () => {
    if (!post || saving.current) return;
    saving.current = true;
    const want = !saved;
    patchPost(post.id, { userHasSaved: want });
    try {
      const res = await api.posts.toggleSave(post.id, want);
      patchPost(post.id, { userHasSaved: res.saved });
      if (res.saved) toast.success(SAVED_TOAST, undefined, { label: 'View', onClick: () => { window.location.assign(SAVED_POSTS_PATH); } });
      else toast.info(UNSAVED_TOAST);
    } catch {
      patchPost(post.id, { userHasSaved: !want });
      toast.error('Couldn’t update your saved stories. Please try again.');
    } finally {
      saving.current = false;
    }
  };

  const share = async () => {
    if (!story) return;
    const url = story.share_url || (post ? buildCanonicalShareUrlForPost(post) : null);
    if (!url) return;
    try {
      if (navigator.share) {
        try {
          await navigator.share({ title: story.headline, text: story.dek ?? undefined, url });
        } catch (error) {
          if ((error as { name?: string } | null)?.name === 'AbortError') return;
          await navigator.clipboard.writeText(url);
          toast.success('Link copied');
        }
      } else {
        await navigator.clipboard.writeText(url);
        toast.success('Link copied');
      }
      if (post) {
        const res = await api.posts.sharePost(post.id).catch(() => null);
        if (res && typeof res.shareCount === 'number') patchPost(post.id, { share_count: res.shareCount });
      }
    } catch {
      toast.error('Couldn’t share this story. Please try again.');
    }
  };

  const onSourceFeedback = async (source: StorySource, reason: SourceFeedbackReason) => {
    try {
      await api.aroundYou.sendSourceFeedback(source.id, reason);
      toast.success('Thanks. We’ll look at this source.');
      return true;
    } catch {
      toast.error('Couldn’t send that. Please try again.');
      return false;
    }
  };

  const mutable = story ? (mutableTopics ?? MUTABLE_FALLBACK).has(story.topic) : false;
  const mute = () => { if (story && onMuteTopic) onMuteTopic(story.topic, story.topic_label); };
  const town = story?.place_label?.split(',')[0] ?? '';

  const missing = !story && (detail.isError || (detail.data === undefined && !detail.isPending));
  const notFound = (detail.error as { statusCode?: number } | null)?.statusCode === 404;

  const body = useMemo(() => {
    if (!story) {
      return missing ? (
        <div className="mx-auto max-w-[68ch] rounded-2xl border border-[var(--p-border)] bg-[var(--p-surface-raised)] p-6 text-center" role="status">
          <p className="m-0 text-sm font-bold text-[var(--p-ink)]">{notFound ? 'This story isn’t available anymore.' : 'This story couldn’t be loaded.'}</p>
          {!notFound ? (
            <button type="button" onClick={() => { void detail.refetch(); }} className="mt-2 text-sm font-semibold text-[var(--p-primary)] hover:underline">
              Try again
            </button>
          ) : null}
        </div>
      ) : (
        <div className="mx-auto max-w-[68ch] space-y-4" aria-hidden="true">
          <div className="aym-shimmer h-52 rounded-2xl" />
          <div className="aym-shimmer h-4 w-1/3 rounded" />
          <div className="aym-shimmer h-8 w-11/12 rounded" />
          <div className="aym-shimmer h-8 w-3/4 rounded" />
          <div className="aym-shimmer h-4 w-full rounded" />
        </div>
      );
    }
    return null;
  }, [story, missing, notFound, detail]);

  const chromeTop = layout === 'page' ? 'top-14' : 'top-0';
  return (
    <article
      className={`aym-paper aym-reader ${layout === 'pane' ? 'flex h-full min-h-0 flex-col' : 'min-h-[calc(100dvh-3.5rem)]'}`}
      data-paper={attribute}
      data-layout={layout}
      aria-label={story ? story.headline : 'Story'}
      data-testid="storyReader"
    >
      <div className={`sticky ${chromeTop} z-30 bg-[var(--p-surface)]`}>
        <div className="flex items-center justify-between gap-2 border-b border-[var(--p-border)] px-4 py-2.5">
          <div className="flex min-w-0 items-center gap-2">
            {onBack ? (
              <button
                type="button"
                onClick={onBack}
                className="inline-flex h-8 flex-shrink-0 items-center gap-1 rounded-xl border border-[var(--p-border)] px-2.5 text-xs font-bold text-[var(--p-ink)] hover:bg-[var(--p-surface-raised)]"
                data-testid="storyBack"
              >
                <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" /> {backLabel}
              </button>
            ) : null}
            {story ? <span className="truncate text-xs font-semibold text-[var(--p-ink-sec)]">{story.topic_label} · {town}</span> : null}
          </div>
          <div className="flex flex-shrink-0 items-center gap-1.5">
            <ChromeButton
              ref={aaRef}
              onClick={() => setControlsOpen((value) => !value)}
              aria-expanded={controlsOpen}
              aria-label="Reading settings"
              data-testid="storyAa"
              className={controlsOpen ? 'border-[var(--p-primary-fill)] bg-[var(--p-primary-tint)] text-[var(--p-ink)]' : 'font-bold text-[var(--p-ink)]'}
            >
              Aa
            </ChromeButton>
            {/* The word says the state ("Save" / "Saved"), so it is no toggle; on a phone it is read, not shown. */}
            <ChromeButton onClick={() => { void toggleSave(); }} disabled={!post} data-testid="storySave" data-saved={saved ? 'true' : 'false'} className={saved ? 'text-[var(--p-primary)]' : ''}>
              {saved ? <BookmarkCheck className="h-3.5 w-3.5" aria-hidden="true" /> : <Bookmark className="h-3.5 w-3.5" aria-hidden="true" />}
              <span className="sr-only sm:not-sr-only">{saved ? 'Saved' : 'Save'}</span>
            </ChromeButton>
            <ChromeButton onClick={() => { void share(); }} disabled={!story} aria-label="Share" data-testid="storyShare">
              <Share2 className="h-3.5 w-3.5" aria-hidden="true" />
              <span className="hidden sm:inline">Share</span>
            </ChromeButton>
            {story && post ? (
              <MoreMenu topicLabel={story.topic_label} mutable={mutable && Boolean(onMuteTopic)} onMute={mute} onReport={() => setReportOpen(true)} />
            ) : null}
          </div>
        </div>
        {controlsOpen ? <ReaderControls onClose={() => setControlsOpen(false)} trigger={aaRef} /> : null}
      </div>

      <div
        ref={scrollRef}
        className={layout === 'pane' ? 'min-h-0 flex-1 overflow-y-auto overscroll-contain scroll-pb-28' : ''}
        onTouchStart={onTouchStart}
        onTouchEnd={onTouchEnd}
      >
        {/* In two panes the floating chat button sits over the pane's foot: the last lines scroll clear of it. */}
        <div className={`px-5 pt-6 sm:px-8 ${layout === 'pane' ? 'pb-40' : 'pb-8'}`}>
          {body}
          {story ? (
            <div className="space-y-6">
              <StoryArticle
                story={story}
                brief={brief}
                timeline={data?.timeline ?? []}
                sources={sources}
                writing={writing && !gaveUp}
                failed={status === 'failed' || gaveUp}
                paper={paper}
                size={size}
                now={now}
                distanceLabel={card?.hero.kind === 'map' ? card.hero.distance_label ?? null : null}
                onSourceFeedback={onSourceFeedback}
                onRetryBrief={gaveUp ? () => {
                  // Ask again: the story as it is now, then the held read (by its own key when the count changed).
                  setWaits(0);
                  void detail.refetch().then(() => { if (waits === 0) void waited.refetch(); });
                } : undefined}
                badgeAction={story.is_sensitive && mutable && onMuteTopic ? (
                  <button type="button" onClick={mute} className="font-semibold text-[var(--p-ink-sec)] underline hover:text-[var(--p-ink)]">
                    Mute {story.topic_label}
                  </button>
                ) : null}
              />
              {/* Under the article once the story itself is read (or couldn't be): drawn from the card alone, it sat
                  under the headline and the brief then pushed it down (CLS 0.08 in two panes, 2026-12-03). */}
              {data || detail.isError ? (
                <div className="mx-auto max-w-[68ch] space-y-6">
                  {post ? (
                    <StoryLocals
                      story={story}
                      post={post}
                      comments={conversation.comments}
                      commentsFailed={conversation.commentsFailed}
                      setComments={conversation.setComments}
                      refresh={async () => {
                        const [fresh] = await Promise.all([conversation.postQuery.refetch(), conversation.commentsQuery.refetch()]);
                        const count = fresh.data?.post?.comment_count;
                        return typeof count === 'number' ? count : null;
                      }}
                      currentUserId={currentUserId}
                    />
                  ) : null}

                  {prevStep || nextStep ? (
                    <nav className="flex items-center justify-between gap-2 border-t border-[var(--p-border)] pt-4" aria-label="More stories">
                      {prevStep ? (
                        <button
                          type="button"
                          onClick={() => onOpenStory(prevStep)}
                          className="inline-flex h-9 max-w-[46%] items-center gap-1 truncate rounded-xl border border-[var(--p-border)] px-3 text-xs font-semibold text-[var(--p-ink-sec)] hover:bg-[var(--p-surface-raised)]"
                          aria-label={`Previous story: ${prevStep.headline}`}
                          data-testid="storyPrev"
                        >
                          <ChevronLeft className="h-3.5 w-3.5 flex-shrink-0" aria-hidden="true" /> Prev
                        </button>
                      ) : <span />}
                      {nextStep ? (
                        <button
                          type="button"
                          onClick={() => onOpenStory(nextStep)}
                          className="inline-flex h-9 min-w-0 max-w-[70%] items-center gap-1 rounded-xl border border-[var(--p-border)] bg-[var(--p-surface-raised)] px-3.5 text-xs font-bold text-[var(--p-primary)] hover:bg-[var(--p-surface-sunken)]"
                          aria-label={`Next story: ${nextStep.headline}`}
                          data-testid="storyNext"
                        >
                          <span className="truncate">Next: {shortHeadline(nextStep.headline)}</span>
                          <ChevronRight className="h-3.5 w-3.5 flex-shrink-0" aria-hidden="true" />
                        </button>
                      ) : null}
                    </nav>
                  ) : null}
                </div>
              ) : null}
            </div>
          ) : null}
        </div>
      </div>

      <ReportModal
        open={reportOpen}
        onClose={() => setReportOpen(false)}
        onSubmit={async (reason, details) => {
          if (!post) return;
          await api.posts.reportPost(post.id, {
            reason: reason as 'spam' | 'harassment' | 'inappropriate' | 'misinformation' | 'other',
            details,
          });
          toast.success('Report submitted');
          setReportOpen(false);
        }}
        entityType="post"
      />
    </article>
  );
}
