'use client';

import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { chatFromHere } from '@/lib/chatReturn';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import * as api from '@pantopus/api';
import PendingPlaceSaver from './PendingPlaceSaver';
import { PreviewBody } from './StartFunnel';
import AskPlaceRow from './AskPlaceRow';
import ErrorState from '@/components/ui/ErrorState';
import { extractApiError } from '@/lib/auth-utils';
import { launchFeatures } from '@/lib/featureFlags';
import { queryKeys } from '@/lib/query-keys';
import { useMe } from '@/lib/me';
import { HIT_AREA } from '@/components/archetypes/place';
import GuidanceScreen from '@/components/guidance/GuidanceScreen';
import { myHomesQuery } from '@/lib/myHomes';

/** When the address was saved (the list's rows carry the saved row's created_at). */
function savedAt(place: api.savedPlaces.SavedPlace): string | null {
  return (place as { created_at?: string }).created_at ?? null;
}

/**
 * SavedPlace is a private bookmark, never a Home or an access credential. `claimInReview`: the overview
 * already shows your claim in review above, so with no saved address there's nothing to start here.
 */
export default function SavedPlaceContext({ previewId, savedPlaceId, claimInReview = false }: { previewId?: string; savedPlaceId?: string; claimInReview?: boolean }) {
  const router = useRouter();
  const queryClient = useQueryClient();
  const [removing, setRemoving] = useState(false);
  const [error, setError] = useState('');
  // The account comes from the shared profile entry; sign-out and account
  // switches replace the whole cache, so it is never another account's.
  const viewer = useMe();
  const userId = viewer.data?.id;
  useEffect(() => api.onTokenChange(() => {
    void queryClient.resetQueries({ queryKey: ['place-entry'] });
  }), [queryClient]);
  const savedKey = queryKeys.savedPlaces(userId ?? null);
  const saved = useQuery({
    queryKey: savedKey, queryFn: () => api.savedPlaces.getSavedPlaces(),
    enabled: !!userId, staleTime: 0, retry: false,
  });
  const places = (saved.data?.savedPlaces ?? []).filter((p) => p.user_id === userId);
  // Guidance cards: a saved address with no home set up yet (the shared list of your homes).
  const homes = useQuery({ ...myHomesQuery(), enabled: !!userId });
  const hasHome = (homes.data?.homes ?? []).some((h) => h.has_home_access === true);
  // `?savedPlace=all` is the list itself; anything else names one address.
  const namedId = savedPlaceId && savedPlaceId !== 'all' ? savedPlaceId : null;
  const active = namedId ? places.find((p) => p.id === namedId) : places[0];
  const preview = useQuery({
    queryKey: ['place-entry', userId, 'preview', active?.id],
    queryFn: () => api.savedPlaces.getPreview(active!.id),
    enabled: !!active && !previewId, staleTime: 60_000, retry: false,
  });

  // Loading shows only while there is nothing to show; refreshes update in place.
  if (viewer.isPending) return <p role="status">Loading your places…</p>;
  if (viewer.isError || !userId) return <ErrorState message="We could not load your account." onRetry={() => viewer.refetch()} />;
  if (previewId) return <PendingPlaceSaver key={`${previewId}:${userId}`} previewId={previewId} userId={userId} onSaved={(place) => {
    queryClient.setQueryData<{ savedPlaces: api.savedPlaces.SavedPlace[] }>(savedKey, (current) => ({
      savedPlaces: [place, ...(current?.savedPlaces ?? []).filter((p) => p.id !== place.id && p.user_id === userId)],
    }));
    void queryClient.invalidateQueries({ queryKey: savedKey });
    void queryClient.invalidateQueries({ queryKey: queryKeys.hub() });
    router.replace(`/app/place?savedPlace=${encodeURIComponent(place.id)}`);
  }} />;
  if (saved.isPending) return <p role="status">Loading your saved places…</p>;
  if (saved.isError) return <ErrorState message="We could not load your saved places." onRetry={() => saved.refetch()} />;
  // Place has loaded (its guidance cards may show): your claim in review above, and nothing to start here.
  if (!active && claimInReview && !savedPlaceId) return <GuidanceScreen name="place" />;
  if (!active) return (
    <section className="rounded-2xl border border-app-border bg-app-surface p-5">
      <GuidanceScreen name="place" facts={{ empty: !namedId && !hasHome }} />
      <h1 className="text-xl font-semibold">{namedId ? 'This saved place is unavailable' : 'Start with a place that matters to you'}</h1>
      {/* Launch cut #1 (Beacon): no Beacons to browse; the copy names Pulse only. */}
      <p className="mt-2 text-app-text-secondary">{launchFeatures.beacon
        ? 'Preview an address and choose whether to save it privately. You can also browse Pulse and Beacons without adding a home.'
        : 'Preview an address and choose whether to save it privately. You can also browse Pulse without adding a home.'}</p>
      <div className="mt-4 flex flex-wrap gap-4">
        <button className={`text-primary-700 dark:text-primary-300 ${HIT_AREA.text}`} onClick={() => router.push('/start')}>Preview an address</button>
        {launchFeatures.beacon && <button className={`text-primary-700 dark:text-primary-300 ${HIT_AREA.text}`} onClick={() => router.push('/app/feed?surface=personas')}>Browse Beacons</button>}
        <button className={`text-primary-700 dark:text-primary-300 ${HIT_AREA.text}`} onClick={() => router.push('/app/homes')}>Manage homes</button>
      </div>
    </section>
  );

  const setup = () => router.push(`/app/homes/new?savedPlace=${encodeURIComponent(active.id)}`);
  return (
    <div>
      {/* Place shows an address you saved: its guidance card (“This is your Place”) may show once it has loaded. */}
      {preview.isPending || homes.isPending ? null : (
        <GuidanceScreen name="place" facts={{ savedAddress: true, savedPlaceId: active.id, savedAt: savedAt(active), hasHome }} />
      )}
      <section className="rounded-2xl border border-app-border bg-app-surface p-5">
        <p className="text-sm text-app-text-secondary">Saved privately · Public address information</p>
        <h1 className="mt-1 break-words text-xl font-semibold">{active.label}</h1>
        {places.length > 1 ? <label className="mt-3 block text-sm">Saved place
          <select className="mt-1 block w-full rounded-lg border border-app-border bg-app-surface p-2" value={active.id} onChange={(event) => router.replace(`/app/place?savedPlace=${encodeURIComponent(event.target.value)}`)}>
            {places.map((p) => <option key={p.id} value={p.id}>{p.label}</option>)}
          </select>
        </label> : null}
        <p className="mt-3 text-sm text-app-text-secondary">Household tools and verification are a separate step. Your saved address does not give access to anyone else’s household.</p>
        <div className="mt-4 flex flex-wrap gap-4">
          <button onClick={() => router.push(`/app/saved-places/${encodeURIComponent(active.id)}/record`)} className={`font-semibold text-primary-700 dark:text-primary-300 ${HIT_AREA.text}`} data-testid="saved-place-record">See this home&apos;s public record</button>
          <button onClick={setup} className={`font-semibold text-primary-700 dark:text-primary-300 ${HIT_AREA.text}`}>Set up this home</button>
          <button disabled={removing} className={`text-app-text-secondary disabled:opacity-50 ${HIT_AREA.text}`} onClick={async () => {
            setRemoving(true); setError('');
            try {
              await api.savedPlaces.remove(active.id);
              await queryClient.invalidateQueries({ queryKey: savedKey });
              await queryClient.invalidateQueries({ queryKey: queryKeys.hub() });
              router.replace('/app/place');
            } catch (err) { setError(extractApiError(err, 'Could not remove this saved place. Try again.')); }
            finally { setRemoving(false); }
          }}>{removing ? 'Removing…' : 'Remove saved place'}</button>
          {/* With no home, this address is the overview. */}
          {hasHome ? <button onClick={() => router.replace('/app/place')} className={`text-app-text-secondary ${HIT_AREA.text}`}>Home overview</button> : null}
        </div>
        {error ? <p role="alert" className="mt-3 text-red-700 dark:text-red-300">{error}</p> : null}
      </section>
      {preview.isPending ? <p role="status" className="mt-4">Loading address information…</p> : null}
      {preview.isError ? <ErrorState message="Your address is saved. We could not refresh its public information." onRetry={() => preview.refetch()} /> : null}
      {preview.data && (preview.data.status === 'ready' || preview.data.status === 'partial') ? <PreviewBody preview={preview.data} onWall={setup} onRetry={() => { void preview.refetch(); }} retrying={preview.isFetching} onRecord={() => router.push(`/app/saved-places/${encodeURIComponent(active.id)}/record`)} recordButton={false} /> : null}
      {preview.data && (preview.data.status === 'unsupported_region' || preview.data.status === 'could_not_place') ? <p className="mt-4 text-app-text-secondary">Your address is saved. Public information is not available for this address yet.</p> : null}
      {/* The assistant about this saved address (LOOKUPORDER SPEC 5.3): its public facts, read for the person's own saved place. */}
      {preview.data && (preview.data.status === 'ready' || preview.data.status === 'partial') ? (
        <div className="mt-2">
          <AskPlaceRow
            label="Ask Pantopus about this place"
            onOpen={() => router.push(chatFromHere(`/app/chat/ai-assistant?surface=place&saved_place_id=${encodeURIComponent(active.id)}`))}
          />
        </div>
      ) : null}
    </div>
  );
}
