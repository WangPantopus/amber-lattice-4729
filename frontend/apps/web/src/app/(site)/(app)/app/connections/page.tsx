'use client';

import { Suspense, useState, type ReactNode } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { useQueries, useQueryClient } from '@tanstack/react-query';
import * as api from '@pantopus/api';
import { Handshake, Mailbox, Search, Send, Ban } from 'lucide-react';
import Image from 'next/image';
import Link from 'next/link';
import { confirmStore } from '@/components/ui/confirm-store';
import { toast } from '@/components/ui/toast-store';
import ErrorState from '@/components/ui/ErrorState';
import { connectionsQuery } from '@/lib/connections';
import { queryKeys } from '@/lib/query-keys';
import type { Relationship, ConnectionRequest, RelationshipUser } from '@pantopus/types';
import { chosenUsername, usernameHandle } from '@pantopus/utils';

type Tab = 'connections' | 'pending' | 'sent' | 'blocked';
const TABS: readonly Tab[] = ['connections', 'pending', 'sent', 'blocked'];

/** A connection request links `?tab=requests` (backend
 *  `notificationService.js`), which is the Requests (`pending`) tab here;
 *  anything unknown opens Connections instead of an empty page. */
function linkedTab(value: string | null): Tab {
  if (value === 'requests') return 'pending';
  return TABS.find((tab) => tab === value) ?? 'connections';
}
type BlockedUserEntry = {
  id: string;
  created_at: string;
  responded_at?: string | null;
  blocked_user?: RelationshipUser | null;
};

function ConnectionsPageContent() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const initialTab = linkedTab(searchParams.get('tab'));

  const [activeTab, setActiveTab] = useState<Tab>(initialTab);
  // Everybody on Pantopus, by name: the search's own people list.
  const findPeople = () => router.push('/app/discover?scope=local_profiles');
  const [actionLoading, setActionLoading] = useState<string | null>(null);
  const queryClient = useQueryClient();

  // Fetch all 4 relationship collections in parallel via useQueries
  const [connectionsQ, pendingQ, sentQ, blockedQ] = useQueries({
    queries: [
      connectionsQuery(),
      {
        queryKey: queryKeys.connectionRequests('pending'),
        queryFn: async (): Promise<ConnectionRequest[]> => {
          const res = await api.relationships.getPendingRequests();
          return res.requests || [];
        },
        staleTime: 30_000,
      },
      {
        queryKey: queryKeys.connectionRequests('sent'),
        queryFn: async (): Promise<ConnectionRequest[]> => {
          const res = await api.relationships.getSentRequests();
          return res.requests || [];
        },
        staleTime: 30_000,
      },
      {
        queryKey: queryKeys.blockedUsers(),
        queryFn: async (): Promise<BlockedUserEntry[]> => {
          const res = await api.relationships.getBlockedUsers();
          return res.blocked || [];
        },
        staleTime: 30_000,
      },
    ],
  });

  const connections: Relationship[] = connectionsQ.data ?? [];
  const pendingRequests: ConnectionRequest[] = pendingQ.data ?? [];
  const sentRequests: ConnectionRequest[] = sentQ.data ?? [];
  const blockedUsers: BlockedUserEntry[] = blockedQ.data ?? [];
  const loading =
    connectionsQ.isPending || pendingQ.isPending || sentQ.isPending || blockedQ.isPending;
  // A tab whose list couldn't be read says so, rather than showing its empty state ("No connections yet",
  // "No blocked users") as if the list were empty.
  const activeQuery = { connections: connectionsQ, pending: pendingQ, sent: sentQ, blocked: blockedQ }[activeTab];
  const activeLoadFailed = activeQuery.isError && activeQuery.data === undefined;
  const loadFailedMessage = {
    connections: 'We couldn\u2019t load your connections.',
    pending: 'We couldn\u2019t load your connection requests.',
    sent: 'We couldn\u2019t load the requests you sent.',
    blocked: 'We couldn\u2019t load your blocked list.',
  }[activeTab];

  // Invalidate all 4 relationship queries after a mutation so they refetch
  const loadData = async () => {
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: queryKeys.connections() }),
      queryClient.invalidateQueries({ queryKey: queryKeys.connectionRequests('pending') }),
      queryClient.invalidateQueries({ queryKey: queryKeys.connectionRequests('sent') }),
      queryClient.invalidateQueries({ queryKey: queryKeys.blockedUsers() }),
    ]);
  };

  // Say why an action failed (a request can be withdrawn, say) and refresh the lists so they match.
  const reportFailure = async (err: unknown, fallback: string) => {
    toast.error(err instanceof Error && err.message ? err.message : fallback);
    await loadData().catch(() => {});
  };

  const handleAccept = async (requestId: string) => {
    setActionLoading(requestId);
    try {
      await api.relationships.acceptRequest(requestId);
      await loadData();
    } catch (err) {
      await reportFailure(err, 'Couldn\u2019t accept this request. Please try again.');
    } finally {
      setActionLoading(null);
    }
  };

  const handleReject = async (requestId: string) => {
    setActionLoading(requestId);
    try {
      await api.relationships.rejectRequest(requestId);
      await loadData();
    } catch (err) {
      await reportFailure(err, 'Couldn\u2019t decline this request. Please try again.');
    } finally {
      setActionLoading(null);
    }
  };

  const handleDisconnect = async (relationshipId: string) => {
    const yes = await confirmStore.open({ title: 'Remove this connection?', description: 'You can reconnect by sending a new request.', confirmLabel: 'Remove', variant: 'destructive' });
    if (!yes) return;
    setActionLoading(relationshipId);
    try {
      await api.relationships.disconnect(relationshipId);
      await loadData();
    } catch (err) {
      await reportFailure(err, 'Couldn\u2019t remove this connection. Please try again.');
    } finally {
      setActionLoading(null);
    }
  };

  const handleUnblock = async (relationshipId: string) => {
    setActionLoading(relationshipId);
    try {
      await api.relationships.unblock(relationshipId);
      await loadData();
    } catch (err) {
      await reportFailure(err, 'Couldn\u2019t unblock. Please try again.');
    } finally {
      setActionLoading(null);
    }
  };

  const tabs: { key: Tab; label: string; count: number }[] = [
    { key: 'connections', label: 'Connections', count: connections.length },
    { key: 'pending', label: 'Requests', count: pendingRequests.length },
    { key: 'sent', label: 'Sent', count: sentRequests.length },
    { key: 'blocked', label: 'Blocked', count: blockedUsers.length },
  ];

  return (
    <div className="max-w-4xl mx-auto px-4 sm:px-6 lg:px-8 py-8">
      <div className="mb-8 flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold text-app-text">Connections</h1>
          <p className="text-app-text-secondary mt-1">Manage your connections and requests</p>
        </div>
        <button type="button" onClick={findPeople} data-testid="connections-find"
          className="inline-flex min-h-[44px] items-center gap-2 rounded-lg bg-primary-600 px-4 text-sm font-semibold text-white transition hover:bg-primary-700">
          <Search className="h-4 w-4" aria-hidden="true" /> Find people
        </button>
      </div>

      {/* Tabs */}
      <div role="tablist" aria-label="Connections" className="flex gap-1 mb-6 bg-app-surface-sunken rounded-xl p-1 overflow-x-auto">
        {tabs.map((tab) => (
          <button
            key={tab.key}
            role="tab"
            aria-selected={activeTab === tab.key}
            // The count is its own span with only a margin before it, so the name read out was "Requests1".
            aria-label={tab.count > 0 ? `${tab.label} (${tab.count})` : undefined}
            onClick={() => setActiveTab(tab.key)}
            className={`flex-1 whitespace-nowrap py-2.5 px-2 sm:px-4 rounded-lg text-sm font-medium transition ${
              activeTab === tab.key
                ? 'bg-app-surface text-app-text shadow-sm'
                : 'text-app-text-secondary hover:text-app-text'
            }`}
          >
            {tab.label}
            {tab.count > 0 && (
              <span className={`ml-2 px-1.5 py-0.5 rounded-full text-xs ${
                activeTab === tab.key ? 'bg-primary-100 text-primary-700' : 'bg-app-surface-sunken text-app-text-secondary'
              }`}>
                {tab.count}
              </span>
            )}
          </button>
        ))}
      </div>

      {activeLoadFailed ? (
        <ErrorState message={loadFailedMessage} onRetry={() => void activeQuery.refetch()} />
      ) : loading ? (
        <div className="text-center py-16">
          <div className="animate-spin rounded-full h-10 w-10 border-b-2 border-primary-600 mx-auto" />
          <p className="mt-4 text-app-text-secondary">Loading...</p>
        </div>
      ) : (
        <>
          {/* Connections Tab */}
          {activeTab === 'connections' && (
            <div className="space-y-3">
              {connections.length === 0 ? (
                <EmptyState
                  icon={<Handshake className="w-10 h-10 text-app-text-muted" />}
                  title="No connections yet"
                  description="Find somebody you know by name, or send them your link."
                  action={(
                    <button type="button" onClick={findPeople} className="inline-flex min-h-[44px] items-center rounded-lg bg-primary-600 px-4 text-sm font-semibold text-white transition hover:bg-primary-700">
                      Find people
                    </button>
                  )}
                />
              ) : (
                connections.map((rel) => (
                  <UserCard
                    key={rel.id}
                    user={rel.other_user}
                    subtitle={`Connected since ${new Date(rel.accepted_at || rel.created_at).toLocaleDateString()}`}
                    href={profileHref(rel.other_user)}
                    actions={
                      <div className="flex gap-2">
                        <button
                          onClick={() => { const href = profileHref(rel.other_user); if (href) router.push(href); }}
                          className="px-3 py-1.5 text-sm bg-primary-600 text-white rounded-lg hover:bg-primary-700"
                        >
                          View
                        </button>
                        <button
                          onClick={() => handleDisconnect(rel.id)}
                          disabled={actionLoading === rel.id}
                          className="px-3 py-1.5 text-sm border border-app-border text-app-text-secondary rounded-lg hover:bg-app-hover disabled:opacity-50"
                        >
                          {actionLoading === rel.id ? '...' : 'Remove'}
                        </button>
                      </div>
                    }
                  />
                ))
              )}
            </div>
          )}

          {/* Pending Requests Tab */}
          {activeTab === 'pending' && (
            <div className="space-y-3">
              {pendingRequests.length === 0 ? (
                <EmptyState
                  icon={<Mailbox className="w-10 h-10 text-app-text-muted" />}
                  title="No pending requests"
                  description="When someone sends you a connection request, it will appear here."
                />
              ) : (
                pendingRequests.map((req) => (
                  <UserCard
                    key={req.id}
                    user={req.requester}
                    note={req.note}
                    subtitle={`Sent ${new Date(req.created_at).toLocaleDateString()}`}
                    href={profileHref(req.requester)}
                    actions={
                      <div className="flex gap-2">
                        <button
                          onClick={() => handleAccept(req.id)}
                          disabled={actionLoading === req.id}
                          className="px-4 py-1.5 text-sm bg-primary-600 text-white rounded-lg hover:bg-primary-700 disabled:opacity-50"
                        >
                          {actionLoading === req.id ? '...' : 'Accept'}
                        </button>
                        <button
                          onClick={() => handleReject(req.id)}
                          disabled={actionLoading === req.id}
                          className="px-4 py-1.5 text-sm border border-app-border text-app-text-secondary rounded-lg hover:bg-app-hover disabled:opacity-50"
                        >
                          Decline
                        </button>
                      </div>
                    }
                  />
                ))
              )}
            </div>
          )}

          {/* Sent Requests Tab */}
          {activeTab === 'sent' && (
            <div className="space-y-3">
              {sentRequests.length === 0 ? (
                <EmptyState
                  icon={<Send className="w-10 h-10 text-app-text-muted" />}
                  title="No sent requests"
                  description="Connection requests you've sent will appear here."
                />
              ) : (
                sentRequests.map((req) => (
                  <UserCard
                    key={req.id}
                    user={req.addressee}
                    subtitle={`Sent ${new Date(req.created_at).toLocaleDateString()}`}
                    href={profileHref(req.addressee)}
                    actions={
                      <span className="text-sm text-yellow-600 bg-yellow-50 px-3 py-1.5 rounded-lg">
                        Pending
                      </span>
                    }
                  />
                ))
              )}
            </div>
          )}

          {/* Blocked Tab */}
          {activeTab === 'blocked' && (
            <div className="space-y-3">
              {blockedUsers.length === 0 ? (
                <EmptyState
                  icon={<Ban className="w-10 h-10 text-app-text-muted" />}
                  title="No blocked connections"
                  description="People you blocked from their profile or a chat are in Blocked users, where you can unblock them."
                  action={
                    <Link href={BLOCKED_USERS_HREF} className="inline-flex px-4 py-2 text-sm bg-primary-600 text-white rounded-lg hover:bg-primary-700">
                      Open Blocked users
                    </Link>
                  }
                />
              ) : (
                blockedUsers.map((rel) => (
                  <UserCard
                    key={rel.id}
                    user={rel.blocked_user}
                    subtitle={`Blocked ${new Date(rel.responded_at || rel.created_at).toLocaleDateString()}`}
                    actions={
                      <button
                        onClick={() => handleUnblock(rel.id)}
                        disabled={actionLoading === rel.id}
                        className="px-4 py-1.5 text-sm border border-app-border text-app-text-secondary rounded-lg hover:bg-app-hover disabled:opacity-50"
                      >
                        {actionLoading === rel.id ? '...' : 'Unblock'}
                      </button>
                    }
                  />
                ))
              )}
              {blockedUsers.length > 0 && (
                <p className="text-sm text-app-text-secondary">
                  People you blocked from their profile or a chat are in{' '}
                  <Link href={BLOCKED_USERS_HREF} className="text-primary-600 hover:underline">Blocked users</Link>.
                </p>
              )}
            </div>
          )}
        </>
      )}
    </div>
  );
}

// ============ Sub-Components ============

/** The card's link to a person's profile: their username, or their id when they haven't chosen one. */
function profileHref(user: RelationshipUser | null | undefined): string | undefined {
  if (user?.username) return `/${user.username}`;
  return user?.id ? `/${user.id}` : undefined;
}

function UserCard({
  user,
  subtitle,
  note,
  href,
  actions,
}: {
  user: RelationshipUser | null | undefined;
  subtitle: string;
  /** What they wrote with their request. */
  note?: string | null;
  /** The person's profile. A blocked person's card has none, so it opens nothing. */
  href?: string;
  actions: React.ReactNode;
}) {
  if (!user) return null;
  // A made-up username (user_…) is never shown as a name or a handle.
  const displayName = user.name || (user.first_name && user.last_name ? `${user.first_name} ${user.last_name}` : null) || chosenUsername(user.username) || 'Pantopus member';

  const identity = (
    <>
      {/* Avatar (the name follows, so screen readers skip it) */}
      <div className="flex-shrink-0" aria-hidden="true">
        {user.profile_picture_url ? (
          <Image src={user.profile_picture_url!} alt={displayName} width={48} height={48} sizes="48px" quality={75} className="w-12 h-12 rounded-full object-cover" />
        ) : (
          <div className="w-12 h-12 rounded-full bg-gradient-to-br from-blue-400 via-purple-500 to-pink-500 flex items-center justify-center text-white text-lg font-bold">
            {displayName[0]?.toUpperCase()}
          </div>
        )}
      </div>

      {/* Info */}
      <div className="flex-1 min-w-0">
        <h3 className="font-semibold text-app-text truncate">{displayName}</h3>
        {usernameHandle(user.username) && <p className="text-sm text-app-text-secondary truncate">{usernameHandle(user.username)}</p>}
        {(user.city || user.state) && (
          <p className="text-xs text-app-text-muted mt-0.5">{[user.city, user.state].filter(Boolean).join(', ')}</p>
        )}
        <p className="text-xs text-app-text-muted">{subtitle}</p>
        {note ? <p className="mt-1.5 whitespace-pre-line break-words text-sm text-app-text">“{note}”</p> : null}
      </div>
    </>
  );

  return (
    // On a phone the actions wrap below the person instead of squeezing their name.
    <div className="bg-app-surface rounded-xl border border-app-border p-4 flex flex-wrap items-center gap-x-4 gap-y-3">
      {/* Avatar and name: one link to the profile, so a keyboard reaches it too */}
      {href ? (
        <Link href={href} className="flex-1 min-w-[12rem] flex items-center gap-4 rounded-lg">
          {identity}
        </Link>
      ) : (
        <div className="flex-1 min-w-[12rem] flex items-center gap-4">{identity}</div>
      )}

      {/* Actions */}
      <div className="flex-shrink-0 ml-auto">{actions}</div>
    </div>
  );
}

function EmptyState({ icon, title, description, action }: { icon: ReactNode; title: string; description: string; action?: ReactNode }) {
  return (
    <div className="text-center py-16 bg-app-surface rounded-xl border border-app-border">
      <div className="mb-4 flex justify-center">{icon}</div>
      <h3 className="text-lg font-semibold text-app-text mb-2">{title}</h3>
      <p className="text-app-text-secondary max-w-sm mx-auto">{description}</p>
      {action && <div className="mt-4">{action}</div>}
    </div>
  );
}

// Blocks made from a profile or a chat (UserBlock) and Identity Firewall blocks aren't
// connection blocks, so this tab never lists them; Blocked users lists and lifts all three.
const BLOCKED_USERS_HREF = '/app/profile/settings/blocked';

export default function ConnectionsPage() {
  return (
    <Suspense>
      <ConnectionsPageContent />
    </Suspense>
  );
}
