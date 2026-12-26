// @ts-nocheck
'use client';

import { Suspense, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import * as api from '@pantopus/api';
import { confirmStore } from '@/components/ui/confirm-store';
import { toast } from '@/components/ui/toast-store';
import UserIdentityLink from '@/components/user/UserIdentityLink';
import type { UserProfile, BusinessUser, Home } from '@pantopus/types';
import { launchFeatures } from '@/lib/featureFlags';
import { searchFailedText } from '@/lib/searchText';
import { chosenUsername, usernameHandle } from '@pantopus/utils';

type Tab = 'all' | 'people' | 'businesses' | 'homes';
type RelationshipState = 'none' | 'pending_sent' | 'pending_received' | 'connected' | 'blocked';

function DiscoverPageContent() {
  const searchParams = useSearchParams();
  const [query, setQuery] = useState('');
  const [loading, setLoading] = useState(false);
  // The query the shown results answer, and whether that search failed: "No results found." is only said
  // after a search for the current text has finished, and a failed search says so instead.
  const [searchedQuery, setSearchedQuery] = useState<string | null>(null);
  const [searchFailed, setSearchFailed] = useState<string | null>(null);
  /** Only the newest search's answer is shown. */
  const asked = useRef(0);
  const [tab, setTab] = useState<Tab>('all');

  const [people, setPeople] = useState<UserProfile[]>([]);
  const [businesses, setBusinesses] = useState<BusinessUser[]>([]);
  const [homes, setHomes] = useState<Home[]>([]);

  const [personState, setPersonState] = useState<Record<string, { relationship: RelationshipState }>>({});
  const [businessFollowing, setBusinessFollowing] = useState<Record<string, boolean>>({});
  const [actionLoading, setActionLoading] = useState<Record<string, boolean>>({});

  const totalCount = people.length + businesses.length + homes.length;

  const runSearch = async (overrideQuery?: string) => {
    const q = (overrideQuery ?? query).trim();
    const mine = ++asked.current;
    if (q.length < 2) {
      setPeople([]);
      setBusinesses([]);
      setHomes([]);
      setPersonState({});
      setBusinessFollowing({});
      setLoading(false);
      return;
    }

    setLoading(true);
    setSearchFailed(null);
    const [peopleRead, businessRead, homesRead] = await Promise.allSettled([
      api.users.searchUsers(q, { type: 'people', limit: 20 }),
      // Launch cut #6 (Business directory): businesses are not searched.
      launchFeatures.businessDirectory ? api.businesses.discoverBusinesses({ q, limit: 20 }) : Promise.resolve({ businesses: [] }),
      api.homes.discoverHomes({ q, limit: 20 }),
    ]);

    if (mine !== asked.current) return;
    const nextPeople = (peopleRead.status === 'fulfilled' && peopleRead.value.users) || [];
    const nextBusinesses = (businessRead.status === 'fulfilled' && businessRead.value.businesses) || [];
    const nextHomes = (homesRead.status === 'fulfilled' && homesRead.value.homes) || [];
    // Nothing found while one of them couldn't be read isn't "No results".
    const failure = [peopleRead, businessRead, homesRead].find((read) => read.status === 'rejected');
    if (failure && nextPeople.length + nextBusinesses.length + nextHomes.length === 0) setSearchFailed(searchFailedText(failure.reason));

    setPeople(nextPeople);
    setBusinesses(nextBusinesses);
    setHomes(nextHomes);

    // Hydrate per-person relationship state for action buttons.
    const statusEntries = await Promise.all(
      nextPeople.map(async (p: UserProfile) => {
        try {
          const s = await api.users.getRelationshipStatus(p.id);
          return [p.id, { relationship: s.relationship as RelationshipState }] as const;
        } catch {
          return [p.id, { relationship: 'none' as RelationshipState }] as const;
        }
      })
    );
    if (mine !== asked.current) return;
    setPersonState(Object.fromEntries(statusEntries));

    const bizFollowMap: Record<string, boolean> = {};
    for (const b of nextBusinesses) bizFollowMap[b.id] = !!b.following;
    setBusinessFollowing(bizFollowMap);
    setSearchedQuery(q);
    setLoading(false);
  };

  // The words go in the address, which starts the search: Back from a result, or a reload, finds it again.
  const submit = () => {
    const q = query.trim();
    if (q.length < 2) return;
    if ((searchParams.get('q') || '').trim() === q) void runSearch(q);
    else window.history.replaceState(null, '', `/app/network?q=${encodeURIComponent(q)}`);
  };

  useEffect(() => {
    const q = (searchParams.get('q') || '').trim();
    if (q.length < 2) return;
    setQuery((prev) => (prev === q ? prev : q));
    void runSearch(q);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [searchParams]);

  const resolveConnectionId = async (targetUserId: string, mode: 'pending' | 'connected') => {
    if (mode === 'pending') {
      const pending = await api.relationships.getPendingRequests();
      const rel = (pending.requests || []).find((r: { requester?: { id?: string }; id?: string }) => r.requester?.id === targetUserId);
      return rel?.id || null;
    }
    const rel = (await api.relationships.getAllConnections()).find((r: { other_user?: { id?: string }; id?: string }) => r.other_user?.id === targetUserId);
    return rel?.id || null;
  };

  const handlePersonConnect = async (personId: string) => {
    const state = personState[personId]?.relationship || 'none';
    // "Connected" removes the connection: ask first, with Connections' own Remove confirmation.
    if (state === 'connected') {
      const yes = await confirmStore.open({ title: 'Remove this connection?', description: 'You can reconnect by sending a new request.', confirmLabel: 'Remove', variant: 'destructive' });
      if (!yes) return;
    }
    setActionLoading((p) => ({ ...p, [`person-connect-${personId}`]: true }));
    try {
      if (state === 'none') {
        await api.relationships.sendRequest(personId);
        setPersonState((p) => ({ ...p, [personId]: { relationship: 'pending_sent' } }));
      } else if (state === 'pending_received') {
        const relId = await resolveConnectionId(personId, 'pending');
        if (relId) {
          await api.relationships.acceptRequest(relId);
          setPersonState((p) => ({ ...p, [personId]: { relationship: 'connected' } }));
        }
      } else if (state === 'connected') {
        const relId = await resolveConnectionId(personId, 'connected');
        if (relId) {
          await api.relationships.disconnect(relId);
          setPersonState((p) => ({ ...p, [personId]: { relationship: 'none' } }));
        }
      }
    } catch (err: unknown) {
      toast.error(err instanceof Error && err.message ? err.message : 'Couldn\u2019t update this connection. Try again.');
    } finally {
      setActionLoading((p) => ({ ...p, [`person-connect-${personId}`]: false }));
    }
  };

  const handleBusinessFollow = async (businessId: string) => {
    setActionLoading((p) => ({ ...p, [`business-follow-${businessId}`]: true }));
    try {
      const following = !!businessFollowing[businessId];
      if (following) {
        await api.businesses.unfollowBusiness(businessId);
        setBusinessFollowing((p) => ({ ...p, [businessId]: false }));
      } else {
        await api.businesses.followBusiness(businessId);
        setBusinessFollowing((p) => ({ ...p, [businessId]: true }));
      }
    } finally {
      setActionLoading((p) => ({ ...p, [`business-follow-${businessId}`]: false }));
    }
  };

  const visiblePeople = tab === 'all' || tab === 'people';
  const visibleBusinesses = launchFeatures.businessDirectory && (tab === 'all' || tab === 'businesses');
  const visibleHomes = tab === 'all' || tab === 'homes';

  const connectionLabel = (r: RelationshipState) => {
    if (r === 'connected') return 'Connected';
    if (r === 'pending_sent') return 'Request Sent';
    if (r === 'pending_received') return 'Accept Request';
    if (r === 'blocked') return 'Blocked';
    return 'Connect';
  };

  const canRunSearch = query.trim().length >= 2;
  const searchedCurrent = searchedQuery === query.trim();
  const failedForCurrent = Boolean(searchFailed) && searchedCurrent;

  const headerText = useMemo(() => {
    if (!canRunSearch) return 'Type at least 2 characters to search.';
    if (loading) return 'Searching...';
    if (failedForCurrent) return 'Couldn\u2019t search right now.';
    if (!searchedCurrent) return 'Press Search to see results.';
    return `${totalCount} result${totalCount === 1 ? '' : 's'}`;
  }, [canRunSearch, loading, totalCount, failedForCurrent, searchedCurrent]);

  return (
    <div className="bg-app min-h-screen">
      <main className="max-w-6xl mx-auto px-4 sm:px-6 lg:px-8 py-6">
        <div className="mb-6">
          <h1 className="text-2xl font-semibold text-app">Discover</h1>
          {/* Launch cut #6 (Business directory): the copy leaves businesses out. */}
          <p className="text-sm text-app-secondary mt-1">{launchFeatures.businessDirectory ? 'Find people, businesses, and homes. Connect, follow, or claim residency.' : 'Find people and homes. Connect or claim residency.'}</p>
        </div>

        <div className="rounded-xl border border-app bg-surface p-4 mb-5">
          <div className="flex gap-2">
            <input
              autoCorrect="off"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') submit();
              }}
              placeholder={launchFeatures.businessDirectory ? 'Search people, business names, or addresses' : 'Search people or addresses'}
              className="flex-1 rounded-lg border border-app-strong px-3 py-2 text-sm text-app bg-surface focus:outline-none focus:ring-2 focus:ring-primary-500"
            />
            <button
              onClick={submit}
              className="rounded-lg bg-black px-4 py-2 text-sm font-semibold text-white hover:bg-gray-900 disabled:opacity-50"
              disabled={!canRunSearch}
            >
              Search
            </button>
          </div>
          <p className="mt-2 text-xs text-app-muted">{headerText}</p>
        </div>

        <div className="mb-4 flex flex-wrap gap-2">
          {[
            ['all', 'All'],
            ['people', 'People'],
            ['businesses', 'Businesses'],
            ['homes', 'Homes'],
          ].filter(([key]) => key !== 'businesses' || launchFeatures.businessDirectory).map(([key, label]) => (
            <button
              key={key}
              onClick={() => setTab(key as Tab)}
              className={`rounded-full px-3 py-1.5 text-sm font-medium border ${
                tab === key ? 'bg-primary-50 border-primary-300 text-primary-700' : 'bg-surface border-app-strong text-app-strong'
              }`}
            >
              {label}
            </button>
          ))}
        </div>

        {visiblePeople && people.length > 0 && (
          <section className="mb-6">
            <h2 className="text-lg font-semibold text-app mb-3">People</h2>
            <div className="grid md:grid-cols-2 gap-3">
              {people.map((p) => {
                const status = personState[p.id] || { relationship: 'none' as RelationshipState };
                const connectBusy = !!actionLoading[`person-connect-${p.id}`];
                return (
                  <div key={p.id} className="rounded-lg border border-app bg-surface p-4 flex items-center justify-between gap-4">
                    <div className="min-w-0">
                      <UserIdentityLink
                        userId={p.id}
                        username={p.username}
                        displayName={p.name || chosenUsername(p.username) || 'Pantopus member'}
                        avatarUrl={p.profile_picture_url || p.profilePicture || null}
                        city={p.city}
                        state={p.state}
                        textClassName="font-semibold text-app hover:underline"
                      />
                      {usernameHandle(p.username) && <p className="text-sm text-app-muted">{usernameHandle(p.username)}</p>}
                      <p className="text-xs text-app-muted">{[p.city, p.state].filter(Boolean).join(', ') || 'Location not set'}</p>
                    </div>
                    <div className="flex gap-2">
                      <button
                        onClick={() => handlePersonConnect(p.id)}
                        disabled={connectBusy || status.relationship === 'pending_sent' || status.relationship === 'blocked'}
                        className="rounded-lg border border-app-strong px-3 py-1.5 text-sm text-app-strong disabled:opacity-50"
                      >
                        {connectBusy ? '...' : connectionLabel(status.relationship)}
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          </section>
        )}

        {visibleBusinesses && businesses.length > 0 && (
          <section className="mb-6">
            <h2 className="text-lg font-semibold text-app mb-3">Businesses</h2>
            <div className="grid md:grid-cols-2 gap-3">
              {businesses.map((b) => {
                const busy = !!actionLoading[`business-follow-${b.id}`];
                const following = !!businessFollowing[b.id];
                return (
                  <div key={b.id} className="rounded-lg border border-app bg-surface p-4 flex items-center justify-between gap-4">
                    <div className="min-w-0">
                      <Link href={b.username ? `/b/${b.username}` : '/app/discover'} className="font-semibold text-app hover:underline">
                        {b.name}
                      </Link>
                      <p className="text-xs text-app-muted">{(b.categories || []).slice(0, 3).join(' • ') || b.business_type || 'Business'}</p>
                      <p className="text-xs text-app-muted">{[b.city, b.state].filter(Boolean).join(', ')}</p>
                    </div>
                    <button
                      onClick={() => handleBusinessFollow(b.id)}
                      disabled={busy}
                      className={`rounded-lg px-3 py-1.5 text-sm border ${
                        following ? 'border-primary-300 bg-primary-50 text-primary-700' : 'border-app-strong text-app-strong'
                      }`}
                    >
                      {busy ? '...' : following ? 'Following' : 'Follow'}
                    </button>
                  </div>
                );
              })}
            </div>
          </section>
        )}

        {visibleHomes && homes.length > 0 && (
          <section className="mb-6">
            <h2 className="text-lg font-semibold text-app mb-3">Homes</h2>
            <div className="grid md:grid-cols-2 gap-3">
              {homes.map((h) => {
                const claimState = h.claim_status;
                const canClaim = !h.is_member && (!claimState || claimState === 'rejected');
                return (
                  <div key={h.id} className="rounded-lg border border-app bg-surface p-4 flex items-center justify-between gap-4">
                    <div className="min-w-0">
                      <Link href={`/app/homes/${h.id}`} className="font-semibold text-app hover:underline">
                        {h.name || h.address}
                      </Link>
                      <p className="text-xs text-app-muted">{[h.city, h.state].filter(Boolean).join(', ')}</p>
                      <p className="text-xs text-app-muted">
                        {h.owner?.name ? `Owner: ${h.owner.name}` : 'Owner info unavailable'}
                      </p>
                    </div>
                    <div className="flex gap-2">
                      <Link
                        href={`/app/homes/${h.id}`}
                        className="rounded-lg border border-app-strong px-3 py-1.5 text-sm text-app-strong"
                      >
                        View
                      </Link>
                      {h.is_member ? (
                        <span className="rounded-lg border border-green-300 bg-green-50 px-3 py-1.5 text-sm text-green-700">Member</span>
                      ) : claimState === 'pending' ? (
                        <Link href={`/app/homes/new?joinHome=${encodeURIComponent(h.id)}`}
                          className="rounded-lg border border-yellow-300 bg-yellow-50 px-3 py-1.5 text-sm text-yellow-700">
                          Review request
                        </Link>
                      ) : canClaim ? (
                        <Link href={`/app/homes/new?joinHome=${encodeURIComponent(h.id)}`}
                          className="rounded-lg border border-app-strong px-3 py-1.5 text-sm text-app-strong">
                          {claimState === 'rejected' ? 'Review and submit again' : 'Request residency'}
                        </Link>
                      ) : (
                        <Link href="/app/homes" className="text-sm text-app-strong">Check My Homes</Link>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </section>
        )}

        {canRunSearch && !loading && failedForCurrent && (
          <div className="rounded-xl border border-app bg-surface p-8 text-center text-app-secondary">
            {searchFailed}{' '}
            <button type="button" onClick={() => void runSearch()} className="font-medium text-primary-600 hover:underline">
              Try again
            </button>
          </div>
        )}

        {canRunSearch && !loading && searchedCurrent && !searchFailed && totalCount === 0 && (
          <div className="rounded-xl border border-app bg-surface p-8 text-center text-app-secondary">
            <p>No people, businesses or screens found. Check the spelling, or try another word.</p>
            <p className="mt-3 text-sm">
              Looking for something else? Posts are in{' '}
              <Link href="/app/feed" className="font-medium text-primary-600 hover:underline">Pulse</Link>, plans in{' '}
              <Link href="/app/plans" className="font-medium text-primary-600 hover:underline">Plans</Link>, and an address in{' '}
              <Link href="/app/place/scout" className="font-medium text-primary-600 hover:underline">Look up an address</Link>.
            </p>
          </div>
        )}
      </main>
    </div>
  );
}

export default function DiscoverPage() {
  return (
    <Suspense>
      <DiscoverPageContent />
    </Suspense>
  );
}
