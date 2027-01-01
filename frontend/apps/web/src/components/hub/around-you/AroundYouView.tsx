'use client';

// Today → Around you's two layouts (Around you Magazine, 2026-12-02). From 1,024 px wide: a newspaper split, the
// magazine in a rail on the left (with Today's title and switch over it) and the live Story Reader beside it, the open
// story highlighted, centred so a 1,920 px window doesn't leave it hugging one side. Narrower: the magazine, and a
// story opens over it as its own page ("← Edition" goes back to where the list was). The open story is the address
// /app/today/around/<id>, so a reload, a link, Back and Forward all keep it.
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from 'react';
import type { QueryKey } from '@tanstack/react-query';
import type { AroundYou, AroundYouMagazine as Magazine, StoryCard, StoryTopicId } from '@pantopus/api';
import { toast } from '@/components/ui/toast-store';
import { leaveStory, pushStoryPath, replaceStoryPath, storyPath, takeAskedStory } from '@/lib/aroundYou';
import AroundYouMagazine from './AroundYouMagazine';
import StoryReader, { type StoryStep } from './StoryReader';
import { mutableTopics, useTopicMutes } from './TopicsButton';

const WIDE = '(min-width: 1024px)';

/** Whether the window is wide enough for two panes. */
export function useWideLayout(): boolean {
  return useSyncExternalStore(
    (listener) => {
      if (typeof window.matchMedia !== 'function') return () => {};
      const query = window.matchMedia(WIDE);
      query.addEventListener?.('change', listener);
      return () => query.removeEventListener?.('change', listener);
    },
    () => (typeof window.matchMedia === 'function' ? window.matchMedia(WIDE).matches : false),
    () => false,
  );
}

/** The grid of two panes (from 1,024 px): the magazine's rail on the left, the reader on the right. */
const SPLIT_GRID = { gridTemplateColumns: 'clamp(320px, 38%, 410px) minmax(0, 1fr)' } as const;
const SPLIT_FRAME = 'h-[calc(100dvh-3.5rem)] min-h-[520px] overflow-hidden border-x border-app bg-app';

function LeadPlaceholder() {
  return (
    <div className="animate-pulse space-y-2" aria-hidden="true">
      <div className="h-3 w-44 rounded bg-surface-muted" />
      <div className="overflow-hidden rounded-2xl border border-app bg-surface">
        <div className="m-3 mb-0 h-40 rounded-2xl bg-surface-muted" />
        <div className="space-y-2.5 p-4">
          <div className="h-3 w-36 rounded bg-surface-muted" />
          <div className="h-5 w-full rounded bg-surface-muted" />
          <div className="h-5 w-3/4 rounded bg-surface-muted" />
          <div className="h-3 w-5/6 rounded bg-surface-muted" />
        </div>
      </div>
    </div>
  );
}

function ReaderPlaceholder() {
  return (
    <div className="mx-auto max-w-[68ch] animate-pulse space-y-4 p-4 sm:p-6" aria-hidden="true">
      <div className="h-56 rounded-2xl bg-surface-muted md:h-72" />
      <div className="h-3 w-48 rounded bg-surface-muted" />
      <div className="h-7 w-full rounded bg-surface-muted" />
      <div className="h-7 w-2/3 rounded bg-surface-muted" />
      <div className="h-4 w-5/6 rounded bg-surface-muted" />
    </div>
  );
}

/**
 * Around you while its answer is on its way and the address already asks for it (?half=around, a story's address): the
 * frame the magazine will fill, two panes from 1,024 px by CSS (so the server's first paint has them too), with Today's
 * title and switch where they will stay. Today used to draw At home first and swap Around you in, which moved the
 * whole page (CLS about 0.22 at 1,440 px, 2026-12-03). `top` is Today's title and switch over the page, `railTop` the
 * same over the rail; `story` a story's address, which a phone shows as a page of its own.
 */
export function AroundYouLoading({ top, railTop, story }: { top: ReactNode; railTop: ReactNode; story: boolean }) {
  return (
    <div data-testid="aroundYouLoading">
      <span className="sr-only" role="status">Loading Around you</span>
      <div className={`hidden lg:grid ${SPLIT_FRAME}`} style={SPLIT_GRID}>
        <div className="flex min-h-0 flex-col border-r border-app bg-app">
          <div className="border-b border-app bg-surface px-4 pb-2.5 pt-4">{railTop}</div>
          <div className="min-h-0 flex-1 overflow-hidden px-4 py-4"><LeadPlaceholder /></div>
        </div>
        <div className="min-h-0 overflow-hidden"><ReaderPlaceholder /></div>
      </div>
      <div className="lg:hidden">
        {story ? <ReaderPlaceholder /> : <>{top}<LeadPlaceholder /></>}
      </div>
    </div>
  );
}

export default function AroundYouView({
  data, queryKey, account, now, storyId, basePath, top, rightNow, rightNowBelow, currentUserId,
}: {
  data: AroundYou & { magazine: Magazine };
  queryKey: QueryKey;
  /** The account the stories are kept for. */
  account: string | null;
  now: number | null;
  /** The story in the address, or null. */
  storyId: string | null;
  /** Where "← Edition" leaves the address ("/app/today?half=around"). */
  basePath: string;
  /** Today's title and switch, drawn over the rail in two panes. */
  top: ReactNode;
  /** The card "Right now", over the news. */
  rightNow?: ReactNode;
  rightNowBelow?: ReactNode;
  currentUserId?: string;
}) {
  const wide = useWideLayout();
  const magazine = data.magazine;
  // The list a story was opened from (Prev / Next) and the card itself (drawn at once, with its distance).
  const [opened, setOpened] = useState<{ card: StoryCard | null; list: StoryCard[] } | null>(null);
  const listScroll = useRef(0);

  const front = useMemo(() => [
    ...(magazine.lead ? [magazine.lead] : []), ...magazine.stories, ...magazine.across_state,
  ], [magazine.lead, magazine.stories, magazine.across_state]);

  // Two panes always show a story: the one in the address, else the lead.
  const shownId = storyId ?? (wide ? magazine.lead?.id ?? front[0]?.id ?? null : null);
  const list = opened?.list.length ? opened.list : front;
  const card = (opened?.card && opened.card.id === shownId ? opened.card : null) ?? list.find((entry) => entry.id === shownId) ?? null;
  const index = shownId ? list.findIndex((entry) => entry.id === shownId) : -1;
  const step = (entry: StoryCard | undefined): StoryStep | null => (entry ? { id: entry.id, headline: entry.headline, card: entry } : null);
  // A story opened from a link (not in the list) uses the server's own neighbours.
  const prev = index >= 0 ? step(list[index - 1]) : null;
  const next = index >= 0 ? step(list[index + 1]) : null;

  const go = useCallback((id: string, mode: 'push' | 'replace') => {
    // Already in the reader (two panes, the story shown beside the list): take the focus there.
    const shown = document.getElementById(`aym-headline-${id}`);
    if (window.location.pathname !== storyPath(id)) {
      if (mode === 'push') {
        listScroll.current = window.scrollY;
        pushStoryPath(id);
      } else {
        replaceStoryPath(id);
      }
    }
    if (shown) {
      takeAskedStory(id);
      shown.focus({ preventScroll: true });
    }
  }, []);

  const openCard = useCallback((entry: StoryCard, from: StoryCard[]) => {
    setOpened({ card: entry, list: from });
    // In two panes the list stays: the address changes in place. On a phone the story is a page of its own.
    go(entry.id, wide || storyId ? 'replace' : 'push');
  }, [go, wide, storyId]);

  const openStep = useCallback((target: StoryStep) => {
    setOpened((prevOpened) => ({ card: target.card ?? null, list: prevOpened?.list ?? front }));
    go(target.id, 'replace');
  }, [go, front]);

  const openId = useCallback((id: string) => {
    const known = front.find((entry) => entry.id === id) ?? null;
    setOpened({ card: known, list: front });
    go(id, wide || storyId ? 'replace' : 'push');
  }, [front, go, wide, storyId]);

  const back = useCallback(() => leaveStory(basePath), [basePath]);

  // Back on a phone: the list comes back where it was, with the focus on the story that was open.
  const lastStory = useRef<string | null>(storyId);
  useEffect(() => {
    const closed = lastStory.current;
    if (!wide && closed && !storyId) {
      const y = listScroll.current;
      requestAnimationFrame(() => {
        window.scrollTo({ top: y });
        const row = document.querySelector<HTMLElement>(`[data-testid="aroundYouLead_${closed}"], [data-testid="aroundYouStory_${closed}"], [data-testid="aroundYouState_${closed}"]`);
        row?.focus({ preventScroll: true });
        // Clear of the tab bar and the header (the page's scroll padding) when it came back under one.
        row?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
      });
    }
    lastStory.current = storyId;
  }, [storyId, wide]);

  // Two panes: when Prev / Next moves the reader on, the list keeps the story it shows in sight.
  useEffect(() => {
    if (!wide || !shownId) return;
    document.querySelector<HTMLElement>(`[data-testid="aroundYouLead_${shownId}"], [data-testid="aroundYouStory_${shownId}"], [data-testid="aroundYouState_${shownId}"]`)
      ?.scrollIntoView({ block: 'nearest' });
  }, [wide, shownId]);

  // Muting from the reader: the story's topic leaves the magazine, so the edition shows again.
  const { setMuted } = useTopicMutes(magazine);
  const mutable = useMemo(() => new Set(mutableTopics(magazine).map((topic) => topic.id)), [magazine]);
  const muteTopic = useCallback((topic: StoryTopicId, label: string) => {
    void setMuted(topic, true).then((ok) => {
      if (!ok) return;
      toast.success(`${label} muted. Your Briefings leave it out too.`, 6000, {
        label: 'Undo',
        onClick: () => { void setMuted(topic, false); },
      });
    });
    if (wide) window.history.replaceState(null, '', basePath);
    else back();
  }, [setMuted, wide, back, basePath]);

  const reader = shownId ? (
    <StoryReader
      key={wide ? 'pane' : 'page'}
      storyId={shownId}
      account={account}
      card={card}
      prev={prev}
      next={next}
      inList={index >= 0}
      onOpenStory={openStep}
      onBack={wide ? undefined : back}
      layout={wide ? 'pane' : 'page'}
      now={now}
      currentUserId={currentUserId}
      onMuteTopic={muteTopic}
      mutableTopics={mutable}
    />
  ) : null;

  if (wide) {
    return (
      <div className={`grid ${SPLIT_FRAME}`} style={SPLIT_GRID} data-testid="aroundYouSplit">
        <div className="min-h-0 border-r border-app bg-app">
          <AroundYouMagazine
            data={data}
            queryKey={queryKey}
            now={now}
            selectedId={shownId}
            onOpen={openCard}
            onOpenStoryId={openId}
            layout="rail"
            top={top}
            rightNow={rightNow}
            rightNowBelow={rightNowBelow}
          />
        </div>
        <div className="min-h-0">
          {reader ?? (
            <div className="flex h-full items-center justify-center p-8 text-center text-sm text-app-text-secondary">
              Pick a story to read it here.
            </div>
          )}
        </div>
      </div>
    );
  }
  return (
    <>
      <div className={storyId ? 'hidden' : undefined}>
        <AroundYouMagazine
          data={data}
          queryKey={queryKey}
          now={now}
          selectedId={null}
          onOpen={openCard}
          onOpenStoryId={openId}
          layout="stack"
          rightNow={rightNow}
          rightNowBelow={rightNowBelow}
        />
      </div>
      {storyId ? <div className="sm:border sm:border-app">{reader}</div> : null}
    </>
  );
}
