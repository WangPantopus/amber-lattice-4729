'use client';

// "Top local briefs around you" in Today's At home card (Around you Magazine, 2026-12-02): the place's top one or two
// Pantopus Briefs (the server leaves muted topics out, as the Morning and Evening Briefings do), each with its story's
// picture when it has one (CONTRACT §7b). Each opens its story in Around you's Story Reader.
import { ChevronRight } from 'lucide-react';
import type { HubTodayLocalBrief } from '@pantopus/types';
import { storyIdFromPath, storyPath } from '@/lib/aroundYou';
import { PictureTile, SMALL_TILE } from './StoryPicture';

export default function LocalBriefs({ briefs, onOpen }: { briefs: HubTodayLocalBrief[]; onOpen: (storyId: string) => void }) {
  if (!briefs.length) return null;
  return (
    <section className="mx-5 mb-4 space-y-2 border-t border-app-border/50 pt-3" aria-labelledby="today-local-briefs" data-testid="todayLocalBriefs">
      <div className="flex flex-col gap-0.5 sm:flex-row sm:items-center sm:justify-between sm:gap-2">
        <h2 id="today-local-briefs" className="text-[11px] font-extrabold uppercase tracking-wider text-app-text-secondary">Top local briefs around you</h2>
        <span className="text-[11px] text-app-text-muted">Leaves out your muted topics</span>
      </div>
      {briefs.map((brief) => {
        const storyId = storyIdFromPath(brief.link) ?? brief.story_id;
        return (
          <a
            key={brief.story_id}
            href={storyPath(storyId)}
            onClick={(event) => {
              if (event.metaKey || event.ctrlKey || event.shiftKey || event.button !== 0) return;
              event.preventDefault();
              onOpen(storyId);
            }}
            data-testid={`todayLocalBrief_${brief.story_id}`}
            className="flex w-full items-center justify-between gap-3 rounded-xl border border-app bg-surface-muted p-3 text-left transition hover-bg-app"
          >
            {/* The story's picture at the row's leading edge; its topic's glyph keeps the place if it can't load. */}
            {brief.thumbnail?.url ? (
              <PictureTile src={brief.thumbnail.url} credit={brief.thumbnail.credit} box={SMALL_TILE} topicLabel={brief.topic_label} />
            ) : null}
            <span className="min-w-0 flex-1">
              <span className="block text-[11px] font-bold text-primary-600">
                {brief.topic_label} · {brief.source_count} {brief.source_count === 1 ? 'source' : 'sources'}
              </span>
              <span className="aym-serif mt-0.5 line-clamp-2 text-sm font-bold leading-snug text-app-text sm:line-clamp-1">{brief.headline}</span>
            </span>
            <span className="inline-flex flex-shrink-0 items-center text-xs font-bold text-primary-600">
              Open <ChevronRight className="h-3.5 w-3.5" aria-hidden="true" />
            </span>
          </a>
        );
      })}
    </section>
  );
}
