'use client';
import { useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { plans } from '@pantopus/api';
import { MapsMenu } from '@/components/map/MapsMenu';
import { useFeatureFlag } from '@/hooks/useFeatureFlag';
import { launchFeatures } from '@/lib/featureFlags';
import type { MapsPlace } from '@/lib/mapsApps';
import { useHolidayCards } from '@/lib/mailbox-queries';
import { sendOneBackPath } from '@/components/mailbox/cards/sendOneBack';
import { detailPath, plansPath, secondaryClass } from './PlansWorkspace';

export function isPlanToday(card: plans.Card) {
  if (card.state === 'live') return true;
  if (card.state !== 'upcoming' || card.dates || !card.starts_at) return false;
  const day = new Intl.DateTimeFormat('en-US', { timeZone: card.timezone });
  return day.format(new Date(card.starts_at)) === day.format(new Date());
}

function seriesContinues(card: plans.Card) {
  const series = card.repeat;
  if (!series || (series.index && series.total && series.index >= series.total)) return false;
  return !series.last_on || !card.starts_on || card.starts_on < series.last_on;
}

function firstNameOf(displayName: string | undefined) {
  return String(displayName || 'the host').trim().split(/\s+/)[0] || 'the host';
}

export function PlanAfterActions({
  card,
  samePeople,
  hasPhotos,
  onDetailPage,
}: {
  card: plans.Card;
  samePeople?: boolean;
  hasPhotos?: boolean;
  onDetailPage?: boolean;
}) {
  const router = useRouter();
  const client = useQueryClient();
  const [chosenFeedback, setChosenFeedback] = useState<'great' | 'ok' | 'not_right' | null>(null);
  const cardsFeatureOn = launchFeatures.holidayCards && launchFeatures.mailbox;
  const season = useHolidayCards({
    enabled: cardsFeatureOn && card.viewer.role === 'guest' && !card.business && Boolean(card.host?.user_id),
    retry: false,
  });
  const answer = useMutation({
    mutationFn: (value: 'great' | 'ok' | 'not_right') => plans.feedback(card.id, value),
    onSuccess: (_data, value) => {
      setChosenFeedback(value);
      client.invalidateQueries({ queryKey: ['plans'] });
    },
  });
  const photosHref = onDetailPage ? '#plan-photos' : detailPath(card.id) + '#plan-photos';

  if (card.viewer.role === 'host') {
    if (card.business) return null;
    const hostAgain = plansPath + '/new?again=' + encodeURIComponent(card.id);
    return (
      <div className="flex flex-wrap gap-2">
        {!seriesContinues(card) && (
          <Link className={secondaryClass} href={hostAgain}>
            Host again
          </Link>
        )}
        {samePeople && (
          <Link className={secondaryClass} href={hostAgain + '&samePeople=1'}>
            Plan the next one with the same people
          </Link>
        )}
        {hasPhotos && !onDetailPage && (
          <Link className={secondaryClass} href={photosHref}>
            Add photos
          </Link>
        )}
      </div>
    );
  }
  if (card.viewer.role !== 'guest') return null;

  const hostFirst = firstNameOf(card.host?.display_name);
  const cardsOpen = Boolean(season.data?.open || season.data?.thank_you);
  const thankYouOpen = Boolean(season.data?.thank_you);
  const showFollowUpRow = (chosenFeedback ?? card.viewer.feedback) !== 'not_right';

  const followUpRow = showFollowUpRow ? (
    <div className="flex flex-wrap gap-2 pt-1">
      {hasPhotos && (
        <Link className={secondaryClass} href={photosHref}>
          Add photos
        </Link>
      )}
      {!card.business && card.host?.user_id && cardsOpen && (
        <button
          type="button"
          className={secondaryClass}
          onClick={() => {
            const base = sendOneBackPath({ userId: card.host.user_id, name: card.host.display_name });
            router.push(thankYouOpen ? `${base}&thanks=1` : base);
          }}
        >
          Send {hostFirst} {thankYouOpen ? 'a thank-you card' : 'a card'}
        </button>
      )}
      <Link className={secondaryClass} href={plansPath + '/new'}>
        Host a plan of your own
      </Link>
    </div>
  ) : null;

  if (answer.isSuccess || card.viewer.feedback_given)
    return (
      <div className="space-y-2">
        <p className="text-sm" role="status">
          Thanks for your feedback.
        </p>
        {followUpRow}
      </div>
    );
  return (
    <section className="space-y-2">
      <h3 className="font-semibold">How was {card.title}?</h3>
      <p className="text-sm">Only Pantopus sees your answer.</p>
      <div className="flex flex-wrap gap-2">
        {(['great', 'ok', 'not_right'] as const).map((value, i) => (
          <button
            key={value}
            className={secondaryClass}
            disabled={answer.isPending}
            onClick={() => answer.mutate(value)}
          >
            {['Great', 'It was OK', 'Something wasn’t right'][i]}
          </button>
        ))}
      </div>
      {answer.isError && <p role="alert">{answer.error.message}</p>}
      {followUpRow}
    </section>
  );
}

export default function TodayPlans() {
  const enabled = useFeatureFlag('plans');
  const photosEnabled = useFeatureFlag('plans_photos');
  const samePeopleEnabled = useFeatureFlag('plans_same_people');
  const router = useRouter();
  const client = useQueryClient();
  const mine = useQuery({ queryKey: ['plans', 'mine'], queryFn: plans.mine, enabled, gcTime: 0 });
  const past = useQuery({
    queryKey: ['plans', 'past-people'],
    queryFn: plans.pastPlans,
    enabled: enabled && samePeopleEnabled,
    retry: false,
    gcTime: 0,
  });
  const way = useMutation({
    mutationFn: plans.onMyWay,
    onSuccess: () => client.invalidateQueries({ queryKey: ['plans'] }),
  });
  const [maps, setMaps] = useState<{ place: MapsPlace; at: HTMLElement } | null>(null);
  const open = useMutation({
    mutationFn: async ({ card, intent, button }: { card: plans.Card; intent: 'meeting' | 'chat'; button: HTMLElement }) => {
      const plan = await plans.detail(card.id);
      if (plan.viewer.role === 'guest' || plan.viewer.role === 'host') {
        if (intent === 'chat' && plan.chat_open && plan.chat_room_id) {
          router.push(
            '/app/chat/' +
              encodeURIComponent(plan.chat_room_id) +
              '?returnTo=' +
              encodeURIComponent(detailPath(card.id)),
          );
          return;
        }
        const place = plan.place;
        if (intent === 'meeting' && place) {
          if (plan.place_kind === 'online' && place.link && /^https?:\/\//i.test(place.link)) {
            window.location.assign(place.link);
            return;
          }
          if (place.latitude != null && place.longitude != null) {
            setMaps({ place: { latitude: place.latitude, longitude: place.longitude, name: place.name || card.title }, at: button });
            return;
          }
        }
      }
      router.push(detailPath(card.id));
    },
  });
  if (!enabled || !mine.data || mine.isError) return null;
  const current = [...mine.data.hosting, ...mine.data.going].filter(isPlanToday);
  const recent = mine.data.recent.filter(
    (c) =>
      c.state === 'ended' &&
      (c.viewer.role === 'host' ? !c.business && !seriesContinues(c) : !c.viewer.feedback_given),
  );
  if (!current.length && !recent.length) return null;
  const pastIds = new Set((past.data?.plans || []).map((p) => p.post_id));
  return (
    <section className="mb-4 space-y-3">
      {maps ? <MapsMenu place={maps.place} at={maps.at} onClose={() => setMaps(null)} /> : null}
      {current.map((c) => (
        <div key={c.id} className="space-y-2 rounded-xl border border-app bg-surface p-4">
          <p className="text-sm">{c.viewer.role === 'host' ? 'You’re hosting today' : 'Going today'}</p>
          <Link className="font-semibold text-primary-700" href={detailPath(c.id)}>
            {c.title}
          </Link>
          <p className="text-sm text-app-muted">
            {c.going_count} going · {c.spots_left} spots left
          </p>
          {c.viewer.role === 'guest' && (
            <button
              className={secondaryClass}
              disabled={open.isPending}
              onClick={(event) => open.mutate({ card: c, intent: 'meeting', button: event.currentTarget })}
            >
              {c.place_kind === 'online' ? 'Join online' : 'Directions'}
            </button>
          )}
          {c.viewer.role === 'host' && !c.business && (
            <button
              className={secondaryClass}
              disabled={open.isPending}
              onClick={(event) => open.mutate({ card: c, intent: 'chat', button: event.currentTarget })}
            >
              Message guests
            </button>
          )}
          {c.viewer.role === 'guest' && c.place_kind !== 'online' && (
            <button
              className={secondaryClass}
              disabled={way.isPending || c.my_request?.on_my_way}
              onClick={() => way.mutate(c.id)}
            >
              {c.my_request?.on_my_way ? 'On the way' : 'On my way'}
            </button>
          )}
        </div>
      ))}
      {(way.error || open.error) && <p role="alert">{(way.error || open.error)?.message}</p>}
      {recent.map((c) => (
        <div key={c.id} className="space-y-2 rounded-xl border border-app bg-surface p-4">
          <Link href={detailPath(c.id)} className="font-semibold text-primary-700">
            {c.title}
          </Link>
          <PlanAfterActions
            card={c}
            samePeople={pastIds.has(c.id)}
            hasPhotos={photosEnabled && !c.business}
          />
        </div>
      ))}
    </section>
  );
}
