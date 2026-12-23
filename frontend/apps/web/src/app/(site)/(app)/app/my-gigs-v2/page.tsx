// @ts-nocheck
'use client';

import { getErrorMessage } from '@pantopus/utils';
import { gigBidCheckoutUrl } from '@/components/gig-detail/GigBidCheckout';

import { useState, useEffect, useCallback, useRef } from 'react';
import { useRouter } from 'next/navigation';
import * as api from '@pantopus/api';
import { getAuthToken } from '@pantopus/api';
import SearchInput from '@/components/SearchInput';
import { GIG_STATUS, statusClasses, statusLabel } from '@/components/statusColors';
import { Inbox } from 'lucide-react';
import ErrorState from '@/components/ui/ErrorState';
import LoadingSkeleton from '@/components/ui/LoadingSkeleton';
import { toast } from '@/components/ui/toast-store';
import { confirmStore } from '@/components/ui/confirm-store';
import type { GigListItem, GigBidWithUser } from '@pantopus/types';
import { ListArchetype } from '@/components/archetypes';
import { useGigListSession } from '@/hooks/useGigListSession';
import { launchFeatures } from '@/lib/featureFlags';

type FilterStatus = 'all' | 'open' | 'assigned' | 'in_progress' | 'completed' | 'cancelled';

function awaitingConfirmation(gig: GigListItem) {
  return gig.status === 'completed' && !Number.isFinite(Date.parse(gig.owner_confirmed_at || ''));
}

function listStatus(gig: GigListItem) {
  return awaitingConfirmation(gig) ? 'in_progress' : gig.status;
}

const ENGAGEMENT_CONFIG: Record<string, { label: string; cls: string }> = {
  instant_accept: { label: '⚡ Need now', cls: 'bg-amber-50 text-amber-700 border border-amber-200' },
  curated_offers: { label: '📋 Offers', cls: 'bg-blue-50 text-blue-700 border border-blue-200' },
  quotes: { label: '💼 Quotes', cls: 'bg-purple-50 text-purple-700 border border-purple-200' },
};



export default function MyGigsV2Page() {
  const router = useRouter();
  const session = useGigListSession();
  const { isCurrent } = session;
  const navigate = (url: string) => { if (isCurrent()) router.push(url); };
  const confirmingGigs = useRef(new Set<string>());
  const rejectingBids = useRef(new Set<string>());
  const loadGeneration = useRef(0);
  const bidsGeneration = useRef(0);
  const [storedGigs, setGigs] = useState<GigListItem[]>([]);
  const gigs = session.active ? storedGigs : [];
  const [loading, setLoading] = useState(true);
  const [fetchError, setFetchError] = useState<string | null>(null);
  const [filter, setFilter] = useState<FilterStatus>('all');
  const [search, setSearch] = useState('');
  const [selectedGig, setSelectedGig] = useState<GigListItem | null>(null);
  const [bids, setBids] = useState<GigBidWithUser[]>([]);
  const [loadingBids, setLoadingBids] = useState(false);
  const [bidsError, setBidsError] = useState<string | null>(null);

  useEffect(() => { if (!getAuthToken()) router.push('/login'); }, [router]);

  useEffect(() => {
    if (!session.active) {
      setGigs([]); setSelectedGig(null); setBids([]); setBidsError(null);
      confirmingGigs.current.clear(); rejectingBids.current.clear();
      loadGeneration.current++; bidsGeneration.current++;
    }
  }, [session.active]);

  const loadGigs = useCallback(async () => {
    if (!isCurrent()) return;
    const generation = ++loadGeneration.current;
    const current = () => isCurrent() && generation === loadGeneration.current;
    try {
      setFetchError(null);
      const response = await api.gigs.getMyGigs({
        limit: 100,
        status: filter === 'all' ? undefined : filter === 'in_progress' ? ['in_progress', 'completed'] : [filter]
      });
      if (!current()) return;
      const resObj = response as Record<string, any>;
      const gigsArray = (resObj.gigs || resObj.data || []) as GigListItem[];
      setGigs(gigsArray);
    } catch (err) {
      if (!current()) return;
      console.error('Failed to load gigs:', err);
      setGigs([]);
      setFetchError('Failed to load your gigs. Please try again.');
    } finally {
      if (current()) setLoading(false);
    }
  }, [filter, isCurrent]);

  useEffect(() => {
    const generation = loadGeneration;
    loadGigs();
    return () => { generation.current++; };
  }, [loadGigs]);

  const closeBids = () => {
    bidsGeneration.current++; setSelectedGig(null); setBids([]); setBidsError(null);
  };

  const loadBidsForGig = async (gigId: string) => {
    if (!isCurrent()) return;
    const generation = ++bidsGeneration.current;
    const current = () => isCurrent() && generation === bidsGeneration.current;
    setLoadingBids(true);
    setBids([]);
    setBidsError(null);
    try {
      const response = await api.gigs.getGigBids(gigId);
      if (!current()) return;
      setBids(response.bids || []);
    } catch {
      if (!current()) return;
      setBids([]);
      setBidsError('Failed to load bids');
    } finally {
      if (current()) setLoadingBids(false);
    }
  };

  const handleViewGig = (gig: GigListItem) => {
    navigate(`/app/gigs-v2/${gig.id}`);
  };

  const handleViewBids = (gig: GigListItem) => {
    if (!isCurrent() || !gigs.includes(gig)) return;
    setBidsError(null);
    setSelectedGig(gig);
    loadBidsForGig(gig.id);
  };

  const handleAcceptBid = (bidId: string) => {
    if (selectedGig && !loadingBids && bids.some(bid => bid.id === bidId && ['pending', 'pending_payment'].includes(bid.status))) {
      navigate(gigBidCheckoutUrl(selectedGig.id, bidId));
    }
  };

  const handleRejectBid = async (bidId: string) => {
    if (!isCurrent() || !selectedGig || loadingBids || !bids.some(bid => bid.id === bidId && bid.status === 'pending')) return;
    const generation = bidsGeneration.current;
    const current = () => isCurrent() && generation === bidsGeneration.current;
    const pendingKey = `${generation}:${bidId}`;
    const yes = await confirmStore.open({ title: 'Reject this bid?', description: 'This bidder will be notified of the rejection.', confirmLabel: 'Reject Bid', variant: 'destructive' });
    if (!yes || !current() || rejectingBids.current.has(pendingKey)) return;
    rejectingBids.current.add(pendingKey);

    try {
      setBidsError(null);
      await api.gigs.rejectBid(selectedGig.id, bidId);
      if (!current()) return;
      toast.info('Bid rejected');
      loadBidsForGig(selectedGig.id);
    } catch (err: unknown) {
      if (current()) setBidsError(err instanceof Error ? err.message : 'Failed to reject bid');
    } finally {
      rejectingBids.current.delete(pendingKey);
    }
  };

  const handleMarkComplete = async (gigId: string) => {
    if (!isCurrent()) return;
    const loaded = gigs.find(gig => gig.id === gigId);
    if (!loaded || !awaitingConfirmation(loaded) || !loaded.completion_review) {
      navigate(`/app/gigs-v2/${gigId}`); return;
    }
    const expectedReview = loaded.completion_review;
    const generation = loadGeneration.current;
    const current = () => isCurrent() && generation === loadGeneration.current;
    const yes = await confirmStore.open({ title: 'Confirm this completed work?', description: 'This approves the worker’s completed task and releases its payment.', confirmLabel: 'Confirm', variant: 'primary' });
    if (!yes || !current() || confirmingGigs.current.has(gigId)) return;
    confirmingGigs.current.add(gigId);

    try {
      const result = await api.gigs.completeGig(gigId, { expectedReview });
      if (!current()) return;
      if (result.gig?.id !== gigId || result.gig.status !== 'completed' || !Number.isFinite(Date.parse(result.gig.owner_confirmed_at || ''))) throw new Error('Completion receipt unavailable. Open the task to check its current state.');
      toast.success('Completion confirmed');
      loadGigs();
    } catch (err: unknown) {
      if (current()) toast.error(getErrorMessage(err));
    } finally {
      confirmingGigs.current.delete(gigId);
    }
  };

  const filteredGigs = gigs.filter(gig => {
    if (filter !== 'all' && listStatus(gig) !== filter) return false;
    if (search.trim()) {
      const q = search.toLowerCase();
      const title = (gig.title || '').toLowerCase();
      const desc = (gig.description || '').toLowerCase();
      const cat = (gig.category || '').toLowerCase();
      if (!title.includes(q) && !desc.includes(q) && !cat.includes(q)) return false;
    }
    return true;
  });

  const stats = {
    all: gigs.length,
    open: gigs.filter(g => g.status === 'open').length,
    assigned: gigs.filter(g => g.status === 'assigned').length,
    in_progress: gigs.filter(g => listStatus(g) === 'in_progress').length,
    completed: gigs.filter(g => listStatus(g) === 'completed').length,
    cancelled: gigs.filter(g => g.status === 'cancelled').length,
  };

  return (
    <div className="min-h-[calc(100vh-64px)]">
      <main className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-6">
        <ListArchetype<GigListItem>
          title="My tasks"
          subtitle={`${gigs.length} total · ${stats.open} open`}
          // Launch cut #4 (Open Gigs): no open task posting.
          primaryAction={launchFeatures.openGigs ? {
            label: 'Quick post',
            onClick: () => navigate('/app/gigs-v2/new'),
          } : undefined}
          headerFilters={
            <SearchInput
              value={search}
              onChange={setSearch}
              placeholder="Search your gigs…"
              className="max-w-sm"
            />
          }
          renderHeader={() => (
            <>
              {(fetchError || session.retired) && (
                <div className="mb-4">
                  <ErrorState message={session.retired ? 'Your session changed. Reopen My tasks to continue.' : fetchError!}
                    onRetry={() => { if (session.retired) window.location.reload(); else void loadGigs(); }} />
                </div>
              )}
              <div className="grid grid-cols-2 md:grid-cols-6 gap-4">
                <StatCard label="All" count={stats.all} active={filter === 'all'} onClick={() => setFilter('all')} />
                <StatCard label="Open" count={stats.open} active={filter === 'open'} onClick={() => setFilter('open')} />
                <StatCard label="Assigned" count={stats.assigned} active={filter === 'assigned'} onClick={() => setFilter('assigned')} />
                <StatCard label="In progress" count={stats.in_progress} active={filter === 'in_progress'} onClick={() => setFilter('in_progress')} />
                <StatCard label="Completed" count={stats.completed} active={filter === 'completed'} onClick={() => setFilter('completed')} />
                <StatCard label="Cancelled" count={stats.cancelled} active={filter === 'cancelled'} onClick={() => setFilter('cancelled')} />
              </div>
            </>
          )}
          loading={loading && !session.retired}
          loadingSlot={<LoadingSkeleton variant="gig-card" count={3} />}
          rows={filteredGigs}
          rowSpacing={4}
          keyExtractor={(gig) => gig.id}
          renderRow={(gig) => (
            <GigCardV2
              gig={gig}
              onView={() => handleViewGig(gig)}
              onViewBids={() => handleViewBids(gig)}
              onClose={() => navigate(`/app/gigs-v2/${gig.id}?action=cancel`)}
              onComplete={() => handleMarkComplete(gig.id)}
            />
          )}
          emptyState={{
            icon: Inbox,
            headline: filter === 'all' ? 'No tasks posted yet' : `No ${filter.replace('_', ' ')} tasks`,
            subcopy: filter === 'all' ? (launchFeatures.openGigs ? 'Post your first task to get started.' : 'Tasks you post will show up here.') : 'Try changing your filter.',
            tone: 'personal',
            ctaLabel: launchFeatures.openGigs ? 'Quick post' : undefined,
            onCtaClick: launchFeatures.openGigs ? () => navigate('/app/gigs-v2/new') : undefined,
          }}
        />
      </main>

      {/* Bids Modal */}
      {session.active && selectedGig && (
        <BidsModal
          gig={selectedGig}
          bids={bids}
          loading={loadingBids}
          error={bidsError}
          onClose={closeBids}
          onAccept={handleAcceptBid}
          onReject={handleRejectBid}
        />
      )}
    </div>
  );
}

function StatCard({
  label,
  count,
  active,
  onClick,
}: {
  label: string;
  count: number;
  active: boolean;
  onClick: () => void;
}) {
  return (
    <button
      onClick={onClick}
      className={`p-4 rounded-xl border-2 transition ${
        active ? 'border-primary-600 bg-primary-50' : 'border-app-border bg-app-surface hover:border-app-border'
      }`}
    >
      <p className="text-3xl font-bold text-app-text">{count}</p>
      <p className="text-sm text-app-text-secondary mt-1">{label}</p>
    </button>
  );
}

function GigCardV2({
  gig,
  onView,
  onViewBids,
  onClose,
  onComplete,
}: {
  gig: GigListItem;
  onView: () => void;
  onViewBids: () => void;
  onClose: () => void;
  onComplete: () => void;
}) {
  const engMode = (gig as any).engagement_mode as string | undefined;
  // Launch cut #4 (Open Gigs): the bidding format (Instant / Offers / Quotes) isn't shown.
  const ec = engMode && launchFeatures.openGigs ? ENGAGEMENT_CONFIG[engMode] : null;
  const isAssignedInstant = engMode === 'instant_accept' && gig.status === 'assigned';

  return (
    <div className="bg-app-surface rounded-xl border border-app-border p-6 hover:shadow-md transition shadow-sm">
      <div className="flex items-start justify-between mb-4">
        <div className="flex-1">
          <div className="flex items-center gap-3 mb-2">
            <h3 className="text-xl font-semibold text-app-text">{gig.title}</h3>
            <span className={`px-3 py-1 rounded-full text-xs font-semibold ${statusClasses(GIG_STATUS, gig.status)}`}>
              {awaitingConfirmation(gig) ? 'Ready to confirm' : statusLabel(GIG_STATUS, gig.status)}
            </span>
            {ec && (
              <span className={`px-2 py-0.5 rounded text-[11px] font-semibold ${ec.cls}`}>
                {ec.label}
              </span>
            )}
          </div>
          <p className="text-app-text-secondary mb-2">{gig.description}</p>
          <div className="flex items-center gap-4 text-sm text-app-text-secondary">
            <span>Posted {gig.created_at ? new Date(gig.created_at || gig.createdAt).toLocaleDateString() : ''}</span>
            <span>·</span>
            <span className="font-medium text-green-600">${gig.price || gig.budget_min}</span>
            <span>·</span>
            <span>{gig.category || 'General'}</span>
          </div>
          {/* Launch cut #4 (Open Gigs): bids are hidden. */}
          {launchFeatures.openGigs && gig.bid_count > 0 && (
            <span className="text-sm text-primary-600 font-medium mt-1 inline-block">
              {gig.bid_count} bid{gig.bid_count !== 1 ? 's' : ''}
            </span>
          )}
          {isAssignedInstant && (
            <div className="mt-2 flex items-center gap-1.5 text-sm text-green-600 font-medium">
              <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M17.657 16.657L13.414 20.9a1.998 1.998 0 01-2.827 0l-4.244-4.243a8 8 0 1111.314 0z" /></svg>
              Helper assigned — check ETA
            </div>
          )}
        </div>
      </div>

      <div className="flex flex-wrap gap-2">
        <button
          onClick={onView}
          className="px-4 py-2 border border-app-border text-app-text-strong rounded-lg hover:bg-app-hover font-medium"
        >
          View Details
        </button>
        {launchFeatures.openGigs && <button
          onClick={onViewBids}
          className="px-4 py-2 bg-primary-600 text-white rounded-lg hover:bg-primary-700 font-medium"
        >
          View Bids {gig.bid_count ? `(${gig.bid_count})` : ''}
        </button>}
        {gig.status === 'open' && (
          <button
            onClick={onClose}
            className="px-4 py-2 border border-app-border text-app-text-strong rounded-lg hover:bg-app-hover font-medium"
          >
            Close Gig
          </button>
        )}
        {(gig.status === 'in_progress' || awaitingConfirmation(gig)) && (
          <button
            onClick={gig.status === 'completed' ? onComplete : onView}
            className="px-4 py-2 bg-green-700 text-white rounded-lg hover:bg-green-800 font-medium"
          >
            {gig.status === 'completed' ? 'Confirm completion' : 'View task'}
          </button>
        )}
      </div>
    </div>
  );
}

function BidsModal({
  gig,
  bids,
  loading,
  error,
  onClose,
  onAccept,
  onReject,
}: {
  gig: GigListItem;
  bids: GigBidWithUser[];
  loading: boolean;
  error: string | null;
  onClose: () => void;
  onAccept: (bidId: string) => void;
  onReject: (bidId: string) => void;
}) {
  return (
    <div className="fixed inset-0 bg-black bg-opacity-50 flex items-center justify-center z-50 p-4">
      <div className="bg-app-surface rounded-xl max-w-3xl w-full max-h-[80vh] overflow-hidden">
        <div className="p-6 border-b border-app-border flex items-center justify-between">
          <h2 className="text-xl font-semibold text-app-text">
            Bids for &quot;{gig.title}&quot;
          </h2>
          <button onClick={onClose} className="text-app-text-muted hover:text-app-text-secondary">
            <svg className="w-6 h-6" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
            </svg>
          </button>
        </div>

        <div className="p-6 overflow-y-auto max-h-[60vh]">
          {error && (
            <div className="mb-4 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">
              {error}
            </div>
          )}
          {loading ? (
            <div className="text-center py-8">
              <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-primary-600 mx-auto"></div>
              <p className="mt-4 text-app-text-secondary">Loading bids...</p>
            </div>
          ) : bids.length === 0 ? (
            <div className="text-center py-8">
              <div className="text-5xl mb-4">📭</div>
              <p className="text-app-text-secondary">No bids yet</p>
            </div>
          ) : (
            <div className="space-y-4">
              {bids.map((bid) => {
                const bidder = bid.bidder || {};
                const bidderDisplayName = bidder.name || [bidder.first_name, bidder.middle_name, bidder.last_name].filter(Boolean).join(' ') || bidder.username || bid.bidder_username || 'Anonymous';
                const bidderInitial = ((bidder.username || bidderDisplayName)?.[0] || '?').toUpperCase();

                return (
                  <div key={bid.id} className="border border-app-border rounded-lg p-4">
                    <div className="flex items-start justify-between mb-3">
                      <div className="flex items-center gap-3">
                        <div className="w-10 h-10 rounded-full bg-gradient-to-br from-blue-400 to-purple-500 flex items-center justify-center text-white font-semibold">
                          {bidderInitial}
                        </div>
                        <div>
                          <p className="font-semibold text-app-text">{bidderDisplayName}</p>
                          <p className="text-sm text-app-text-secondary">
                            {new Date(bid.created_at).toLocaleDateString()}
                          </p>
                        </div>
                      </div>
                      <div className="text-right">
                        <p className="text-2xl font-bold text-green-600">${bid.amount || bid.bid_amount}</p>
                        <p className={`text-xs px-2 py-1 rounded-full mt-1 font-semibold ${
                          bid.status === 'pending' ? 'bg-amber-50 text-amber-700' :
                          bid.status === 'accepted' ? 'bg-teal-50 text-teal-700' :
                          'bg-red-50 text-red-600'
                        }`}>
                          {bid.status?.toUpperCase()}
                        </p>
                      </div>
                    </div>

                    {bid.message && (
                      <p className="text-app-text-strong mb-3 bg-app-surface-raised p-3 rounded-lg">
                        &quot;{bid.message}&quot;
                      </p>
                    )}

                    {bid.status === 'pending_payment' && (
                      <button onClick={() => onAccept(bid.id)} className="px-4 py-2 bg-emerald-600 text-white rounded-lg">
                        Resume payment
                      </button>
                    )}
                    {bid.status === 'pending' && (
                      <div className="flex gap-2">
                        <button
                          onClick={() => onAccept(bid.id)}
                          className="flex-1 px-4 py-2 bg-green-700 text-white rounded-lg hover:bg-green-800 font-medium"
                        >
                          Accept Bid
                        </button>
                        <button
                          onClick={() => onReject(bid.id)}
                          className="flex-1 px-4 py-2 border border-app-border text-app-text-strong rounded-lg hover:bg-app-hover font-medium"
                        >
                          Reject
                        </button>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>

        <div className="p-6 border-t border-app-border">
          <button
            onClick={onClose}
            className="w-full px-4 py-2 border border-app-border text-app-text-strong rounded-lg hover:bg-app-hover font-medium"
          >
            Close
          </button>
        </div>
      </div>
    </div>
  );
}
