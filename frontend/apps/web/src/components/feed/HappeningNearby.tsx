'use client';

// Pulse where few people have posted yet (Growth G6.2): what is live around the area being viewed, clearly labeled as
// what it is — open Plans nearby (while Plans is on) and Around you's local briefs, which open in Today's Story Reader
// where they live. Both are reads the app already makes elsewhere; with neither, nothing is drawn.
import Link from 'next/link';
import { useQuery } from '@tanstack/react-query';
import { CalendarDays, ChevronRight, Newspaper } from 'lucide-react';
import { plans } from '@pantopus/api';
import { useFeatureFlag } from '@/hooks/useFeatureFlag';
import { useMe } from '@/lib/me';
import { aroundYouQuery, briefsFromEdition, storyPath } from '@/lib/aroundYou';
import { detailPath, plansPath } from '@/components/plans/PlansWorkspace';

function planWhen(card: plans.Card): string {
  if (card.time_text) return card.time_text;
  if (!card.starts_at) return card.day_part || '';
  return new Intl.DateTimeFormat('en-US', {
    timeZone: card.timezone, weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit',
  }).format(new Date(card.starts_at));
}

export default function HappeningNearby({ latitude, longitude, locationLabel }: {
  latitude: number;
  longitude: number;
  locationLabel?: string;
}) {
  const plansOn = useFeatureFlag('plans');
  const account = useMe().data?.id ?? null;
  const nearby = useQuery({
    queryKey: ['plans', 'pulse-nearby', latitude, longitude],
    queryFn: () => plans.nearby({ latitude, longitude }, 'week', ''),
    enabled: plansOn,
    staleTime: 300_000,
    retry: false,
  });
  const around = useQuery({ ...aroundYouQuery(account, { latitude, longitude }), enabled: !!account });
  const openPlans = (nearby.data?.items ?? []).filter((card) => card.audience === 'nearby').slice(0, 3);
  const briefs = around.data?.available ? briefsFromEdition(around.data.magazine) : [];
  if (!openPlans.length && !briefs.length) return null;

  const row = 'flex items-center gap-3 rounded-xl border border-app bg-surface p-3 text-left transition hover-bg-app';
  const label = 'flex items-center gap-1.5 text-[11px] font-extrabold uppercase tracking-wider text-app-muted';
  return (
    <section data-testid="pulseHappeningNearby" aria-labelledby="pulse-happening-nearby" className="mb-4 rounded-2xl border border-app bg-surface p-4">
      <h3 id="pulse-happening-nearby" className="text-sm font-bold text-app">
        Happening {locationLabel ? `around ${locationLabel}` : 'nearby'}
      </h3>
      {openPlans.length ? (
        <div className="mt-3 space-y-2">
          <div className="flex items-center justify-between">
            <p className={label}><CalendarDays className="h-3.5 w-3.5" aria-hidden="true" /> Plans this week</p>
            <Link href={plansPath} className="text-xs font-semibold text-primary-600 hover:underline">See all</Link>
          </div>
          {openPlans.map((card) => (
            <Link key={card.id} href={detailPath(card.id)} className={row} data-testid={`pulseNearbyPlan_${card.id}`}>
              <span className="min-w-0 flex-1">
                <span className="block truncate text-sm font-semibold text-app">{card.title}</span>
                <span className="block truncate text-xs text-app-muted">
                  {[planWhen(card), card.business?.name ?? card.area.city].filter(Boolean).join(' · ')}
                </span>
              </span>
              <ChevronRight className="h-4 w-4 flex-shrink-0 text-app-muted" aria-hidden="true" />
            </Link>
          ))}
        </div>
      ) : null}
      {briefs.length ? (
        <div className="mt-3 space-y-2">
          <p className={label}><Newspaper className="h-3.5 w-3.5" aria-hidden="true" /> Local news · from Today’s Around you</p>
          {briefs.map((brief) => (
            <Link key={brief.story_id} href={storyPath(brief.story_id)} className={row} data-testid={`pulseNearbyBrief_${brief.story_id}`}>
              <span className="min-w-0 flex-1">
                <span className="block text-[11px] font-bold text-primary-600">
                  {brief.topic_label} · {brief.source_count} {brief.source_count === 1 ? 'source' : 'sources'}
                </span>
                <span className="block text-sm font-semibold leading-snug text-app line-clamp-2">{brief.headline}</span>
              </span>
              <ChevronRight className="h-4 w-4 flex-shrink-0 text-app-muted" aria-hidden="true" />
            </Link>
          ))}
        </div>
      ) : null}
    </section>
  );
}
