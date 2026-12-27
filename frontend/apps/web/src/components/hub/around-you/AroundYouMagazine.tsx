'use client';

// Today → Around you as a local magazine (founder, 2026-12-02), in the app's own look: the topic chips (muted ones
// hidden), a strip for something happening now, the lead story, the stories around the town and county, "Coming up"
// with Add to Calendar, the state's stories, the edition's sources, and every earlier story by day for as long as
// there are any. A chip shows that topic's list instead. Each story opens in the Story Reader.
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useInfiniteQuery, type QueryKey } from '@tanstack/react-query';
import { CalendarPlus, Check, ChevronRight, MessageCircle, Repeat2 } from 'lucide-react';
import type { AroundYou, AroundYouMagazine as Magazine, MagazineUpcoming, StoryCard } from '@pantopus/api';
import { shownPostReactions, summaryReactionEmojis, viewerPostReaction } from '@pantopus/ui-utils';
import { AROUND_ALL, aroundYouListQuery, dayLabel, listStories, shelfDateLabel, shortAgo, storyPath } from '@/lib/aroundYou';
import StoryHero, { StoryTile, storyMasthead } from './StoryHero';
import { PictureTile, SMALL_TILE, TILE, storyPicture } from './StoryPicture';
import { addedToCalendar, downloadIcs, rememberAdded } from './calendar';
import { useAppPaper } from './readerSettings';
import { safeHttpUrl } from '@/lib/safeHttpUrl';
import './aroundYou.css';

const SECTION = 'mb-2 px-0.5 text-[11px] font-bold uppercase tracking-wider text-app-text-secondary';

/** "3 sources", "1 source". */
const sourcesLabel = (count: number) => `${count} ${count === 1 ? 'source' : 'sources'}`;

/** The town in a place label ("Vancouver" from "Vancouver, WA"). */
export const townOf = (label: string | null | undefined) => (label ?? '').split(',')[0].trim();

/** A story from the town or its county (not the wider metro area or the state). */
const isLocal = (card: Pick<StoryCard, 'geo_tier'>) => card.geo_tier === 'place' || card.geo_tier === 'county';

/**
 * The rows' heading: "Around Camas & Clark County" ("Around Clark County" when the edition is the county itself). A
 * thin edition's rows may hold no story of its own place: then they are titled by what they are ("Nearby", or "Top
 * stories across Iowa"), each row naming its place, and never as an "Around <Town>" with nothing from the town.
 */
function aroundHeading(town: string, magazine: Pick<Magazine, 'coverage' | 'stories' | 'state_label'>): string {
  const state = magazine.state_label ?? 'the state';
  if (!magazine.stories.some(isLocal)) {
    if (magazine.stories.every((card) => card.geo_tier === 'state')) return `Top stories across ${state}`;
    return magazine.stories.some((card) => card.geo_tier === 'state') ? `Nearby & across ${state}` : 'Nearby';
  }
  const county = townOf(magazine.coverage.find((ring) => ring.tier === 'county')?.label);
  return county && county.toLowerCase() !== town.toLowerCase() ? `Around ${town} & ${county}` : `Around ${town}`;
}

/** "Here's what's happening across Iowa": where a thin edition's stories come from instead. */
function widerPhrase(magazine: Pick<Magazine, 'lead' | 'stories' | 'across_state' | 'state_label'>): string {
  const cards = [...(magazine.lead ? [magazine.lead] : []), ...magazine.stories];
  const metro = cards.some((card) => card.geo_tier === 'metro');
  const state = magazine.across_state.length > 0 || cards.some((card) => card.geo_tier === 'state');
  const name = magazine.state_label ?? 'the state';
  if (metro && state) return `Here’s what’s happening nearby and across ${name}.`;
  if (metro) return 'Here’s what’s happening nearby.';
  if (state) return `Here’s what’s happening across ${name}.`;
  return 'Here’s what’s coming up.';
}

/** The reactions and replies under a card: "👍 34", "💬 14 replies". */
function Counts({ card, lead = false }: { card: StoryCard; lead?: boolean }) {
  const post = card.post;
  if (!post) return null;
  const reactions = shownPostReactions(post);
  const total = reactions.reduce((sum, entry) => sum + entry.count, 0);
  const emoji = summaryReactionEmojis(reactions, viewerPostReaction(post), lead ? 3 : 2).join('') || card.reaction_palette[0]?.emoji || '👍';
  const replies = post.comment_count ?? 0;
  const reposts = post.share_count ?? 0;
  const parts: ReactNode[] = [];
  if (total > 0) parts.push(<span key="r"><span aria-hidden="true">{emoji}</span> {total}<span className="sr-only">{total === 1 ? ' reaction' : ' reactions'}</span></span>);
  if (replies > 0) {
    parts.push(
      <span key="c" className="inline-flex items-center gap-1">
        <MessageCircle className="h-3 w-3" aria-hidden="true" />
        {replies} {lead ? (replies === 1 ? 'local' : 'locals') : (replies === 1 ? 'reply' : 'replies')}
      </span>,
    );
  }
  if (lead && reposts > 0) parts.push(<span key="s" className="inline-flex items-center gap-1"><Repeat2 className="h-3 w-3" aria-hidden="true" />{reposts}<span className="sr-only">{reposts === 1 ? ' repost' : ' reposts'}</span></span>);
  return parts.length ? <>{parts}</> : null;
}

/**
 * A story from the metro area or the state carries its place on its line ("Politics & gov · Portland area · …"), so
 * nobody reads another county's story as their own; the town's and county's own stories don't need it.
 */
function widerPlace(card: StoryCard): string | null {
  return (card.geo_tier === 'metro' || card.geo_tier === 'state') && card.place_label ? card.place_label : null;
}

/** The line over a row: topic (amber on sensitive stories) · the metro or state's place · N sources · updated ago. */
function RowMeta({ card, now }: { card: StoryCard; now: number | null }) {
  const place = widerPlace(card);
  return (
    <div className="mb-1 flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-[11px] font-semibold">
      <span className={card.is_sensitive ? 'text-amber-700' : 'text-primary-600'}>{card.topic_label}</span>
      {place ? (
        <>
          <span className="text-app-text-muted" aria-hidden="true">·</span>
          <span className="text-app-text-secondary" data-testid="aroundYouStoryPlace">{place}</span>
        </>
      ) : null}
      <span className="text-app-text-muted" aria-hidden="true">·</span>
      <span className="text-app-text-secondary">{sourcesLabel(card.source_count)}</span>
      {now !== null ? (
        <>
          <span className="text-app-text-muted" aria-hidden="true">·</span>
          <span className="text-app-text-muted">{shortAgo(card.updated_at, now)}</span>
        </>
      ) : null}
    </div>
  );
}

/** A story row: the topic line, the serif headline, two lines of dek, counts, and the 64 px tile. */
function StoryRow({ card, now, selected, onOpen }: {
  card: StoryCard;
  now: number | null;
  selected: boolean;
  onOpen: (card: StoryCard) => void;
}) {
  return (
    <a
      href={storyPath(card.id)}
      onClick={(event) => {
        if (event.metaKey || event.ctrlKey || event.shiftKey || event.button !== 0) return;
        event.preventDefault();
        onOpen(card);
      }}
      aria-current={selected ? 'true' : undefined}
      data-testid={`aroundYouStory_${card.id}`}
      className={`relative flex items-start justify-between gap-3 p-3.5 transition focus-visible:z-10 focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-primary-500 ${
        selected ? 'bg-primary-50' : 'hover-bg-app'
      }`}
    >
      {selected ? <span className="absolute inset-y-2 left-0 w-1 rounded-r bg-primary-600" aria-hidden="true" /> : null}
      <div className="min-w-0 flex-1">
        <RowMeta card={card} now={now} />
        <h3 className="aym-serif m-0 mb-1 line-clamp-3 text-base font-bold leading-snug text-app-text">{card.headline}</h3>
        {card.dek ? <p className="m-0 line-clamp-2 text-xs leading-relaxed text-app-text-secondary">{card.dek}</p> : null}
        <div className="mt-2 flex flex-wrap items-center gap-3 text-[11px] font-semibold text-app-text-muted">
          <Counts card={card} />
          {card.rights_tier === 'civic_full' ? <span className="text-emerald-600">Official brief</span> : null}
        </div>
      </div>
      <StoryTile card={card} />
    </a>
  );
}

function LeadCard({ card, now, selected, onOpen }: {
  card: StoryCard;
  now: number | null;
  selected: boolean;
  onOpen: (card: StoryCard) => void;
}) {
  const paper = useAppPaper();
  const full = card.rights_tier !== 'commercial_brief';
  // The story's picture leads the card (CONTRACT §7b: a picture wins over a map or a figure); one that can't load gives
  // way to the story's masthead in the same box.
  const picture = storyPicture(card);
  const hero: StoryCard['hero'] = picture && card.hero.kind !== 'licensed_media'
    ? { kind: 'licensed_media', items: [{ url: picture.url, alt: '', credit: picture.credit, license: '' }] }
    : card.hero;
  return (
    <section aria-label="Lead story">
      <div className="mb-2 flex items-center justify-between gap-2 px-0.5">
        <span className="truncate text-[11px] font-bold uppercase tracking-wider text-app-text-secondary">Lead story · {card.place_label}</span>
        {now !== null ? <span className="flex-shrink-0 whitespace-nowrap text-[11px] font-semibold text-primary-600">Updated {shortAgo(card.updated_at, now)}</span> : null}
      </div>
      <a
        href={storyPath(card.id)}
        onClick={(event) => {
          if (event.metaKey || event.ctrlKey || event.shiftKey || event.button !== 0) return;
          event.preventDefault();
          onOpen(card);
        }}
        aria-current={selected ? 'true' : undefined}
        data-testid={`aroundYouLead_${card.id}`}
        className={`block overflow-hidden rounded-2xl border bg-surface shadow-sm transition hover:shadow-md focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary-500 ${
          selected ? 'border-primary-600 ring-2 ring-primary-600/25' : 'border-app'
        }`}
      >
        {/* The picture repeats what the card says (its headline, its figure), so the link reads only the words. */}
        <div className="aym-paper bg-transparent p-3 pb-0" data-paper="auto" aria-hidden="true">
          <StoryHero
            hero={hero}
            compact
            paper={paper}
            headline={card.headline}
            masthead={hero.kind === 'licensed_media' ? storyMasthead(card) : null}
          />
        </div>
        <div className="p-4">
          <div className="mb-1.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] font-semibold text-app-text-secondary">
            <span className={card.is_sensitive ? 'text-amber-700' : 'text-primary-600'}>{card.topic_label}</span>
            {widerPlace(card) ? (
              <>
                <span aria-hidden="true">·</span>
                <span data-testid="aroundYouStoryPlace">{widerPlace(card)}</span>
              </>
            ) : null}
            <span aria-hidden="true">·</span>
            <span>{sourcesLabel(card.source_count)}</span>
            {card.timeline_count > 1 ? (
              <>
                <span aria-hidden="true">·</span>
                <span>{card.timeline_count} updates</span>
              </>
            ) : null}
          </div>
          <h2 className="aym-serif m-0 mb-1.5 line-clamp-4 text-xl font-bold leading-snug text-app-text">{card.headline}</h2>
          {card.dek ? <p className="m-0 mb-3 text-xs leading-relaxed text-app-text-secondary">{card.dek}</p> : null}
          {/* The picture's credit, for screen readers (the picture itself repeats the card). */}
          {picture?.credit ? <span className="sr-only">{picture.credit}</span> : null}
          <div className="flex items-center justify-between gap-3 border-t border-app pt-2.5 text-xs">
            <div className="flex flex-wrap items-center gap-3 font-semibold text-app-text-secondary"><Counts card={card} lead /></div>
            <span className="inline-flex flex-shrink-0 items-center gap-0.5 font-bold text-primary-600">
              {full ? 'Read story' : 'Read brief'} <ChevronRight className="h-3.5 w-3.5" aria-hidden="true" />
            </span>
          </div>
        </div>
      </a>
    </section>
  );
}

function AlertStrip({ alert, onOpenStory }: { alert: NonNullable<Magazine['alert']>; onOpenStory: (storyId: string) => void }) {
  const tone = alert.tone === 'red'
    ? 'border-red-200 bg-red-50 text-red-700'
    : alert.tone === 'primary' ? 'border-sky-200 bg-sky-50 text-primary-600' : 'border-amber-200 bg-amber-50 text-amber-700';
  const content = (
    <>
      <span className="min-w-0">
        <span className="block text-[11px] font-bold uppercase tracking-wider">{alert.eyebrow}</span>
        <span className="block truncate text-xs font-semibold text-app-text">{alert.title}</span>
      </span>
      {alert.story_id || alert.url ? <span className="flex-shrink-0 text-xs font-bold">{alert.story_id ? 'Brief →' : 'Details ↗'}</span> : null}
    </>
  );
  const className = `flex w-full items-center justify-between gap-3 rounded-2xl border px-3.5 py-2.5 text-left transition hover:opacity-90 ${tone}`;
  if (alert.story_id) {
    const id = alert.story_id;
    return (
      <a
        href={storyPath(id)}
        onClick={(event) => { if (event.metaKey || event.ctrlKey || event.button !== 0) return; event.preventDefault(); onOpenStory(id); }}
        className={className}
        data-testid="aroundYouAlert"
      >
        {content}
      </a>
    );
  }
  const details = safeHttpUrl(alert.url);
  if (details) return <a href={details} target="_blank" rel="noopener noreferrer" className={className} data-testid="aroundYouAlert">{content}</a>;
  return <div className={className} role="status" data-testid="aroundYouAlert">{content}</div>;
}

function UpcomingShelf({ items, town, onOpenStory }: { items: MagazineUpcoming[]; town: string; onOpenStory: (storyId: string) => void }) {
  const [added, setAdded] = useState<Set<string>>(new Set());
  useEffect(() => { setAdded(addedToCalendar()); }, []);
  return (
    <section aria-label={`Coming up around ${town}`}>
      <div className="mb-2 flex items-center justify-between px-0.5">
        <h2 className="m-0 text-[11px] font-bold uppercase tracking-wider text-app-text-secondary">Coming up around {town}</h2>
        <span className="text-[11px] font-semibold text-app-text-muted">Local calendars</span>
      </div>
      <ul className="aym-no-scrollbar -mx-1 -mt-1 flex snap-x scroll-px-1 gap-2.5 overflow-x-auto px-1 pb-1 pt-1" data-no-swipe>
        {items.map((item) => {
          const when = shelfDateLabel(item, Date.now());
          const isAdded = added.has(`upcoming-${item.id}`);
          const title = item.story_id ? (
            <a
              href={storyPath(item.story_id)}
              onClick={(event) => { if (event.metaKey || event.ctrlKey || event.button !== 0) return; event.preventDefault(); onOpenStory(item.story_id as string); }}
              className="hover:underline"
            >
              {item.title}
            </a>
          ) : safeHttpUrl(item.url) ? (
            <a href={safeHttpUrl(item.url) ?? undefined} target="_blank" rel="noopener noreferrer" className="hover:underline">{item.title}</a>
          ) : item.title;
          return (
            <li key={item.id} className="flex w-56 flex-shrink-0 snap-start flex-col justify-between rounded-2xl border border-app bg-surface p-3">
              <div className="flex items-start gap-2">
                <div className="min-w-0 flex-1">
                  <span className="mb-2 inline-block rounded-lg bg-primary-100 px-2 py-0.5 text-[10px] font-bold text-primary-600">{when}</span>
                  <div className="mb-1 text-xs font-bold leading-snug text-app-text">{title}</div>
                  {item.place_label ? <div className="text-[11px] text-app-text-secondary">{item.place_label}</div> : null}
                </div>
                {/* Its story's picture (CONTRACT §7b); the calendar's glyph keeps the place if it can't load. */}
                {item.thumbnail?.url ? (
                  <PictureTile src={item.thumbnail.url} credit={item.thumbnail.credit} box={SMALL_TILE} calendar />
                ) : null}
              </div>
              <div className="mt-3 flex items-center justify-between gap-2 border-t border-app pt-2">
                <span className="truncate text-[10px] text-app-text-muted">{item.source_name}</span>
                <button
                  type="button"
                  onClick={() => {
                    // The calendar gets the whole LOCATION (a street address a maps app can find); the card shows the venue.
                    downloadIcs({ ...item, place_label: item.location ?? item.place_label, detail: item.source_name }, `upcoming-${item.id}`);
                    rememberAdded(`upcoming-${item.id}`);
                    setAdded((prev) => new Set(prev).add(`upcoming-${item.id}`));
                  }}
                  aria-label={isAdded ? `${item.title} added to your calendar. Add again` : `Add ${item.title} to your calendar`}
                  className={`inline-flex h-7 flex-shrink-0 items-center gap-1 rounded-lg px-2 text-[10px] font-bold ${
                    isAdded ? 'bg-emerald-50 text-emerald-600' : 'bg-surface-muted text-primary-600 hover-bg-app'
                  }`}
                >
                  {isAdded ? <Check className="h-3 w-3" aria-hidden="true" /> : <CalendarPlus className="h-3 w-3" aria-hidden="true" />}
                  {isAdded ? 'Added' : 'Cal'}
                </button>
              </div>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

function StateShelf({ label, cards, selectedId, onOpen }: {
  label: string;
  cards: StoryCard[];
  selectedId: string | null;
  onOpen: (card: StoryCard) => void;
}) {
  const many = cards.length > 1;
  return (
    <section aria-label={`Across ${label}`}>
      <h2 className={SECTION}>Across {label}</h2>
      <ul className={many ? 'aym-no-scrollbar -mx-1 -mt-1 flex snap-x scroll-px-1 gap-2.5 overflow-x-auto px-1 pb-1 pt-1' : ''} data-no-swipe>
        {cards.map((card) => {
          const source = card.sources_preview[0];
          const access = source ? (source.access === 'subscription' ? 'Subscription' : source.access === 'official' ? 'Official' : 'Free') : null;
          const picture = storyPicture(card);
          return (
            <li key={card.id} className={many ? 'w-72 flex-shrink-0 snap-start' : ''}>
              <a
                href={storyPath(card.id)}
                onClick={(event) => { if (event.metaKey || event.ctrlKey || event.button !== 0) return; event.preventDefault(); onOpen(card); }}
                aria-current={selectedId === card.id ? 'true' : undefined}
                data-testid={`aroundYouState_${card.id}`}
                className={`block h-full rounded-2xl border bg-surface p-4 transition hover:shadow-sm ${
                  selectedId === card.id ? 'border-primary-600 ring-2 ring-primary-600/25' : 'border-app'
                }`}
              >
                <div className="flex items-start gap-3">
                  <div className="min-w-0 flex-1">
                    <div className="mb-1 text-[11px] font-bold text-primary-600">
                      {source ? `${source.outlet_name}${access ? ` · ${access}` : ''}` : card.topic_label}
                    </div>
                    <h3 className="aym-serif m-0 mb-1 line-clamp-4 text-base font-bold leading-snug text-app-text">{card.headline}</h3>
                  </div>
                  {/* The story's picture (CONTRACT §7b); its topic's glyph keeps the place if it can't load. */}
                  {picture ? (
                    <PictureTile src={picture.url} credit={picture.credit} box={TILE} topic={card.topic} topicLabel={card.topic_label} />
                  ) : null}
                </div>
                {card.dek ? <p className="m-0 line-clamp-3 text-xs text-app-text-secondary">{card.dek}</p> : null}
              </a>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

/** Rows under day headings ("Today", "Yesterday", "Sunday, Nov 30"); `prefix` reads "Earlier · …". */
function DayGroups({ cards, now, selectedId, onOpen, prefix, dated = true }: {
  cards: StoryCard[];
  now: number | null;
  selectedId: string | null;
  onOpen: (card: StoryCard) => void;
  prefix?: string;
  dated?: boolean;
}) {
  const groups: { day: string; cards: StoryCard[] }[] = [];
  for (const card of cards) {
    const day = dated && now !== null ? dayLabel(card.published_at, now) : '';
    const last = groups[groups.length - 1];
    if (last && last.day === day) last.cards.push(card);
    else groups.push({ day, cards: [card] });
  }
  return (
    <>
      {groups.map((group, index) => (
        <section key={`${group.day}-${index}`} aria-label={group.day || prefix || 'Stories'}>
          {group.day || prefix ? <h2 className={SECTION}>{[prefix, group.day].filter(Boolean).join(' · ')}</h2> : null}
          <div className="divide-y divide-app overflow-hidden rounded-2xl border border-app bg-surface">
            {group.cards.map((card) => <StoryRow key={card.id} card={card} now={now} selected={selectedId === card.id} onOpen={onOpen} />)}
          </div>
        </section>
      ))}
    </>
  );
}

/** Reads more as the end comes near, and offers a button for the same. */
function MoreLoader({ hasNext, loading, onMore, testId }: { hasNext: boolean; loading: boolean; onMore: () => void; testId: string }) {
  const ref = useRef<HTMLDivElement>(null);
  const latest = useRef(onMore);
  latest.current = onMore;
  useEffect(() => {
    const node = ref.current;
    if (!node || !hasNext || typeof IntersectionObserver === 'undefined') return undefined;
    const observer = new IntersectionObserver((entries) => {
      if (entries.some((entry) => entry.isIntersecting) && !loading) latest.current();
    }, { rootMargin: '600px 0px' });
    observer.observe(node);
    return () => observer.disconnect();
  }, [hasNext, loading]);
  if (!hasNext) return null;
  return (
    <div ref={ref} className="flex justify-center py-2">
      <button
        type="button"
        onClick={onMore}
        disabled={loading}
        data-testid={testId}
        className="h-9 rounded-xl border border-app bg-surface px-4 text-xs font-semibold text-app-muted transition hover-bg-app disabled:opacity-60"
      >
        {loading ? 'Loading…' : 'Show more'}
      </button>
    </div>
  );
}

function ChipsRow({ topics, active, onChange }: { topics: Magazine['topics']; active: string; onChange: (id: string) => void }) {
  return (
    <div role="group" aria-label="Topics" data-testid="aroundYouLists" className="aym-no-scrollbar -mx-1 -my-1 flex gap-1.5 overflow-x-auto px-1 pb-1.5 pt-1">
      {topics.map((topic) => (
        <button
          key={topic.id}
          type="button"
          onClick={() => onChange(topic.id)}
          aria-pressed={active === topic.id}
          data-testid={`aroundYouList_${topic.id}`}
          className={`h-8 flex-shrink-0 whitespace-nowrap rounded-xl px-3 text-xs font-semibold transition ${
            active === topic.id ? 'bg-primary-600 text-white shadow-sm' : 'border border-app bg-surface text-app-text-secondary hover-bg-app'
          }`}
        >
          {topic.label}
        </button>
      ))}
    </div>
  );
}

export interface MagazineOpen {
  (card: StoryCard, list: StoryCard[]): void;
}

export default function AroundYouMagazine({
  data, queryKey, now, selectedId, onOpen, onOpenStoryId, layout, top, rightNow, rightNowBelow,
}: {
  data: AroundYou & { magazine: Magazine };
  /** The first page's kept key (the lists sit under it). */
  queryKey: QueryKey;
  now: number | null;
  /** The story open beside the list (two panes), highlighted. */
  selectedId: string | null;
  /** Opens a card; `list` is the order Prev / Next follow. */
  onOpen: MagazineOpen;
  /** Opens a story known only by id (the alert, a "Coming up" entry). */
  onOpenStoryId: (storyId: string) => void;
  /** 'rail': the left column of two panes (its own scroll); 'stack': the page. */
  layout: 'rail' | 'stack';
  /** Over the chips in the rail: Today's title, the switch. */
  top?: ReactNode;
  /** One good idea for this moment, over the news (`finding_things`). */
  rightNow?: ReactNode;
  /** The same card when it came late: after the first stories, so nothing being read moves. */
  rightNowBelow?: ReactNode;
}) {
  const magazine = data.magazine;
  const town = townOf(magazine.place_label);
  const chips = useMemo(() => magazine.topics.filter((topic) => !topic.muted), [magazine.topics]);
  const [chosen, setChosen] = useState<string>(AROUND_ALL);
  const list = chips.some((topic) => topic.id === chosen) ? chosen : AROUND_ALL;
  const scrollRef = useRef<HTMLDivElement>(null);

  // The front page's stories, in the order Prev / Next follow.
  const front = useMemo(() => [
    ...(magazine.lead ? [magazine.lead] : []), ...magazine.stories, ...magazine.across_state,
  ], [magazine.lead, magazine.stories, magazine.across_state]);
  const frontIds = useMemo(() => new Set(front.map((card) => card.id)), [front]);

  // Earlier (under All, from the magazine's cursor, read once its end is near) or the chosen chip's list.
  const [nearEnd, setNearEnd] = useState(false);
  const pageEnd = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const node = pageEnd.current;
    if (nearEnd || !node || list !== AROUND_ALL) return undefined;
    if (typeof IntersectionObserver === 'undefined') { setNearEnd(true); return undefined; }
    const observer = new IntersectionObserver((entries) => {
      if (entries.some((entry) => entry.isIntersecting)) setNearEnd(true);
    }, { root: layout === 'rail' ? scrollRef.current : null, rootMargin: '900px 0px' });
    observer.observe(node);
    return () => observer.disconnect();
  }, [nearEnd, list, layout]);
  const base = aroundYouListQuery(queryKey, list);
  const more = useInfiniteQuery({
    ...base,
    initialPageParam: list === AROUND_ALL ? magazine.next : null,
    enabled: list === AROUND_ALL ? Boolean(magazine.next) && nearEnd : true,
  });
  const moreCards = useMemo(() => listStories(more.data, list === AROUND_ALL ? frontIds : undefined), [more.data, list, frontIds]);

  const open = (card: StoryCard) => onOpen(card, list === AROUND_ALL ? [...front, ...moreCards] : moreCards);
  const change = (id: string) => {
    setChosen(id);
    if (layout === 'rail') scrollRef.current?.scrollTo({ top: 0 });
  };

  const empty = !magazine.lead && !magazine.stories.length && !magazine.across_state.length && !magazine.upcoming.length;
  const listTitle = chips.find((topic) => topic.id === list)?.label ?? '';
  const dated = list !== 'events' && list !== 'talked';
  const sections = list === AROUND_ALL ? (
    <>
      {magazine.alert ? <AlertStrip alert={magazine.alert} onOpenStory={onOpenStoryId} /> : null}
      {rightNow}
      {empty ? (
        <div className="rounded-2xl border border-app bg-surface p-6 text-center" data-testid="aroundYouEmpty">
          <p className="m-0 text-sm font-bold text-app-text">Nothing new around {town} yet</p>
          <p className="m-0 mt-1 text-xs text-app-text-secondary">New stories from local sources arrive through the day.</p>
        </div>
      ) : null}
      {!empty && !(magazine.lead && isLocal(magazine.lead)) && !magazine.stories.some(isLocal) ? (
        // A place whose own sources have nothing yet still has its area's and state's: say so, then show them.
        <p className="m-0 rounded-2xl border border-app bg-surface px-4 py-3 text-xs leading-relaxed text-app-text-secondary" data-testid="aroundYouNothingLocal">
          <strong className="font-semibold text-app-text">Nothing new around {town} yet.</strong> {widerPhrase(magazine)}
        </p>
      ) : null}
      {magazine.lead ? <LeadCard card={magazine.lead} now={now} selected={selectedId === magazine.lead.id} onOpen={open} /> : null}
      {magazine.stories.length ? (
        <section aria-label={`Around ${town}`}>
          <h2 className={SECTION}>{aroundHeading(town, magazine)}</h2>
          <div className="divide-y divide-app overflow-hidden rounded-2xl border border-app bg-surface">
            {magazine.stories.map((card) => <StoryRow key={card.id} card={card} now={now} selected={selectedId === card.id} onOpen={open} />)}
          </div>
        </section>
      ) : null}
      {rightNowBelow}
      {magazine.upcoming.length ? <UpcomingShelf items={magazine.upcoming} town={town} onOpenStory={onOpenStoryId} /> : null}
      {magazine.across_state.length ? (
        <StateShelf label={magazine.state_label ?? 'the state'} cards={magazine.across_state} selectedId={selectedId} onOpen={open} />
      ) : null}
      {magazine.coverage.length ? (
        <p className="m-0 rounded-2xl border border-app bg-surface-muted p-3 text-[11px] leading-relaxed text-app-text-muted" data-testid="aroundYouCoverage">
          <strong className="text-app-text-strong">Edition sources active:</strong> {magazine.coverage.map((ring) => ring.label).join(' · ')}.
        </p>
      ) : null}
      <div ref={pageEnd} aria-hidden="true" />
      {moreCards.length ? <DayGroups cards={moreCards} now={now} selectedId={selectedId} onOpen={open} prefix="Earlier" /> : null}
    </>
  ) : (
    <>
      {moreCards.length ? (
        <DayGroups cards={moreCards} now={now} selectedId={selectedId} onOpen={open} dated={dated} prefix={dated ? undefined : listTitle} />
      ) : null}
      {!more.isLoading && !more.isError && moreCards.length === 0 ? (
        <div className="rounded-2xl border border-app bg-surface p-6 text-center" data-testid="aroundYouListEmpty">
          <p className="m-0 text-sm font-bold text-app-text">No stories in this topic yet</p>
          <p className="m-0 mt-1 text-xs text-app-text-secondary">
            {list === 'talked' ? 'No one has replied or reacted yet. Open a story and be the first.' : 'Try another topic, or check your muted topics.'}
          </p>
        </div>
      ) : null}
      {more.isLoading ? (
        <div className="space-y-2" aria-label="Loading" role="status">
          {[0, 1, 2].map((key) => <div key={key} className="h-24 animate-pulse rounded-2xl border border-app bg-surface" />)}
        </div>
      ) : null}
    </>
  );

  const tail = (
    <>
      {more.isError && moreCards.length === 0 && (list !== AROUND_ALL || nearEnd) ? (
        <p className="px-1 text-sm text-app-text-secondary" role="status">
          Couldn’t load {list === AROUND_ALL ? 'earlier stories' : 'this list'}.{' '}
          <button type="button" className="font-semibold text-app-link hover:underline" onClick={() => { void more.refetch(); }}>Try again</button>
        </p>
      ) : null}
      <MoreLoader hasNext={Boolean(more.hasNextPage)} loading={more.isFetchingNextPage} onMore={() => { void more.fetchNextPage(); }} testId="aroundYouMore" />
      {!more.hasNextPage && moreCards.length > 0 && (more.data?.pages.length ?? 0) > 1 ? (
        <p className="px-1 pb-2 text-center text-xs text-app-text-secondary" data-testid="aroundYouEnd">That’s everything so far.</p>
      ) : null}
    </>
  );

  if (layout === 'rail') {
    return (
      <div className="flex h-full min-h-0 flex-col" data-testid="aroundYouPanel">
        <div className="border-b border-app bg-surface px-4 pb-2.5 pt-4">
          {top}
          {chips.length > 1 ? <ChipsRow topics={chips} active={list} onChange={change} /> : null}
        </div>
        <div ref={scrollRef} className="min-h-0 flex-1 space-y-5 overflow-y-auto overscroll-contain px-4 py-4">
          {sections}
          {tail}
        </div>
      </div>
    );
  }
  return (
    <div className="space-y-5" data-testid="aroundYouPanel">
      {chips.length > 1 ? <ChipsRow topics={chips} active={list} onChange={change} /> : null}
      {sections}
      {tail}
    </div>
  );
}
