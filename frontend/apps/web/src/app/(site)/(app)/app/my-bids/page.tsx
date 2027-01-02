// @ts-nocheck
'use client';

import { useState, useEffect, useRef } from 'react';
import { useRouter } from 'next/navigation';
import { useQuery } from '@tanstack/react-query';
import * as api from '@pantopus/api';
import { getAuthToken } from '@pantopus/api';
import { queryKeys } from '@/lib/query-keys';
import { useGigListSession } from '@/hooks/useGigListSession';
import {
  CalendarDays, DollarSign, Frown, MessageCircle, Clock, CheckCircle,
  XCircle, Ban, Hourglass, Handshake, Bell, PartyPopper, Rocket,
  CheckSquare, Mailbox,
} from 'lucide-react';
import { AskedOfYou } from '@/components/book-again/RequestLists';
import SearchInput from '@/components/SearchInput';
import { matchesTyped } from '@/lib/searchText';
import { BID_STATUS, statusClasses } from '@/components/statusColors';
import { formatTimeAgo as timeAgo } from '@pantopus/ui-utils';
import ErrorState from '@/components/ui/ErrorState';
import LoadingSkeleton from '@/components/ui/LoadingSkeleton';
import { toast } from '@/components/ui/toast-store';
import { confirmStore } from '@/components/ui/confirm-store';
import { ListArchetype } from '@/components/archetypes';
import { ProBadge } from '@/components/ProBadge';
import type { Gig, GigBidWithUser } from '@pantopus/types';
import Badge from '@/components/deals/Badge';

type FilterStatus = 'all' | 'pending' | 'accepted' | 'rejected' | 'countered' | 'withdrawn' | 'expired';

const WITHDRAW_REASONS = [
  { value: 'schedule_conflict', label: 'Schedule conflict', icon: CalendarDays },
  { value: 'underpriced', label: 'Underpriced my bid', icon: DollarSign },
  { value: 'mistake', label: 'Made a mistake', icon: Frown },
  { value: 'other', label: 'Other reason', icon: MessageCircle },
];

export default function MyBidsPage() {
  const router = useRouter();
  const session = useGigListSession();
  const withdrawAttempt = useRef(0);
  const withdrawingNow = useRef(false);
  const [filter, setFilter] = useState<FilterStatus>('all');
  const [search, setSearch] = useState('');
  const [withdrawModal, setWithdrawModal] = useState<{ gigId: string; bidId: string } | null>(null);
  const [withdrawReason, setWithdrawReason] = useState('');
  const [withdrawing, setWithdrawing] = useState(false);

  // Auth guard
  useEffect(() => {
    if (!getAuthToken()) router.push('/login');
  }, [router]);

  const bidsQuery = useQuery<GigBidWithUser[]>({
    queryKey: [...queryKeys.myBids(), session.key],
    enabled: session.active,
    gcTime: 0,
    queryFn: async () => {
      if (!session.isCurrent()) return [];
      const response = await api.gigs.getMyBids({ limit: 200 });
      if (!session.isCurrent()) return [];
      const resObj = response as Record<string, any>;
      return (resObj?.bids || resObj?.data || []) as GigBidWithUser[];
    },
    staleTime: 30_000,
  });

  const bids = session.active ? bidsQuery.data ?? [] : [];
  const loading = !session.retired && bidsQuery.isPending;
  const fetchError = session.retired ? 'Your session changed. Reopen My bids to continue.'
    : bidsQuery.error ? 'Failed to load your bids. Please try again.' : null;
  // Nothing loaded is not "no bids": its error replaces the empty state, with no
  // zero counts. Bids already on screen stay, with the error above them.
  const loadFailedMessage = bids.length === 0 ? fetchError : null;

  // Shim so mutation handlers keep their imperative refetch behavior
  const loadBids = () => { if (session.isCurrent()) void bidsQuery.refetch(); };
  const retryBids = () => session.retired ? window.location.reload() : loadBids();

  const handleViewGig = (gigId: string) => { if (session.isCurrent()) router.push(`/app/gigs/${gigId}`); };

  const closeWithdrawModal = () => { withdrawAttempt.current++; withdrawingNow.current = false; setWithdrawing(false); setWithdrawModal(null); };

  const openWithdrawModal = (gigId: string, bidId: string) => {
    if (!session.isCurrent()) return;
    withdrawAttempt.current++; withdrawingNow.current = false; setWithdrawing(false);
    setWithdrawReason('');
    setWithdrawModal({ gigId, bidId });
  };

  const handleWithdrawBid = async () => {
    if (!withdrawModal || !session.isCurrent() || withdrawingNow.current) return;
    const attempt = withdrawAttempt.current;
    const current = () => session.isCurrent() && withdrawAttempt.current === attempt;
    withdrawingNow.current = true; setWithdrawing(true);
    try {
      await api.gigs.withdrawBid(withdrawModal.gigId, withdrawModal.bidId, withdrawReason || undefined);
      if (!current()) return;
      setWithdrawModal(null);
      loadBids();
    } catch (err: unknown) {
      if (current()) toast.error(err instanceof Error ? err.message : 'Failed to withdraw bid');
    } finally {
      if (current()) { withdrawingNow.current = false; setWithdrawing(false); }
    }
  };

  const handleAcceptCounter = async (gigId: string, bidId: string, also: { key: string; label: string }[] = []) => {
    if (!session.isCurrent()) return;
    const yes = await confirmStore.open({ title: 'Accept this counter-offer?', description: also.length ? `Your bid amount will be updated, and you also agree to: ${also.map((item) => item.label).join(' · ')}.` : 'Your bid amount will be updated to match the counter-offer.', confirmLabel: 'Accept', variant: 'primary' });
    if (!yes || !session.isCurrent()) return;
    try {
      await (also.length ? api.gigs.acceptCounter(gigId, bidId, also.map((item) => item.key)) : api.gigs.acceptCounter(gigId, bidId));
      loadBids();
    } catch (err: unknown) {
      if (session.isCurrent()) toast.error(err instanceof Error ? err.message : 'Failed to accept counter-offer');
    }
  };

  const handleDeclineCounter = async (gigId: string, bidId: string) => {
    if (!session.isCurrent()) return;
    const yes = await confirmStore.open({ title: 'Decline this counter-offer?', description: 'Your original bid will remain active.', confirmLabel: 'Decline', variant: 'destructive' });
    if (!yes || !session.isCurrent()) return;
    try {
      await api.gigs.declineCounter(gigId, bidId);
      loadBids();
    } catch (err: unknown) {
      if (session.isCurrent()) toast.error(err instanceof Error ? err.message : 'Failed to decline counter-offer');
    }
  };

  const handleStartWork = async (bid: { gig_id?: string; gig?: { id?: string; accepted_at?: string | null; price?: number | string | null; payment_id?: string | null } | null }) => {
    if (!session.isCurrent()) return;
    const gigId = bid.gig_id || bid.gig?.id || '';
    const yes = await confirmStore.open({ title: 'Start working on this gig?', description: 'The gig owner will be notified that you have started.', confirmLabel: 'Start', variant: 'primary' });
    if (!yes || !session.isCurrent()) return;
    try {
      // Bind the terms this list rendered when the projection carries them, so a
      // stale card cannot start an assignment it never showed.
      const gig = bid.gig;
      if (gig && gig.accepted_at !== undefined) {
        await api.gigs.startGig(gigId, {
          expectedAcceptedAt: typeof gig.accepted_at === 'string' ? gig.accepted_at : null,
          expectedPrice: typeof gig.price === 'number' || typeof gig.price === 'string' ? gig.price : null,
          expectedPaymentId: typeof gig.payment_id === 'string' ? gig.payment_id : null,
        });
      } else {
        await api.gigs.startGig(gigId);
      }
      loadBids();
    } catch (err: unknown) {
      if (!session.isCurrent()) return;
      const serverData = err && typeof err === 'object' ? (err as { data?: Record<string, unknown> }).data : undefined;
      if (serverData?.code === 'ASSIGNMENT_CHANGED') {
        toast.error(typeof serverData.error === 'string' ? serverData.error : 'The task changed before work could start. Refresh its details.');
        loadBids();
      } else {
        toast.error(err instanceof Error ? err.message : 'Failed to start gig');
      }
    }
  };

  const handleMarkCompleted = async (bid: GigBidWithUser & { gig?: Gig | null }) => {
    if (!session.isCurrent()) return;
    const yes = await confirmStore.open({ title: 'Mark this gig as completed?', description: 'This will notify the gig owner for confirmation.', confirmLabel: 'Complete', variant: 'primary' });
    if (!yes || !session.isCurrent()) return;
    try {
      // Keep the assignment the worker confirmed, even if the list refetched
      // while the dialog was open. A missing field is not a known null.
      const { gig, gig_id: gigId, user_id: workerId } = bid;
      if (!workerId || !gigId || gig?.id !== gigId || gig.accepted_by !== workerId
        || gig.status !== 'in_progress' || gig.accepted_at === undefined || gig.started_at === undefined
        || gig.payment_id === undefined || gig.price === undefined) {
        throw new Error('Reopen the task to confirm your current assignment.');
      }
      const response = await api.gigs.markGigCompleted(gigId, undefined, {
        expectedAcceptedAt: gig.accepted_at,
        expectedStartedAt: gig.started_at,
        expectedPrice: gig.price,
        expectedPaymentId: gig.payment_id,
      });
      if (!session.isCurrent()) return;
      const receipt = response?.gig;
      if (!receipt || receipt.id !== gigId || receipt.status !== 'completed' || receipt.accepted_by !== workerId
        || receipt.accepted_at !== gig.accepted_at || receipt.started_at !== gig.started_at
        || receipt.payment_id !== gig.payment_id || receipt.price !== gig.price
        || !Number.isFinite(Date.parse(receipt.worker_completed_at || ''))
        || (receipt.completion_note ?? null) !== null || (receipt.completion_photos ?? []).length !== 0
        || (receipt.completion_checklist ?? []).length !== 0) {
        throw new Error('Completion could not be confirmed. Reopen the task to check its status.');
      }
      loadBids();
    } catch (err: unknown) {
      if (!session.isCurrent()) return;
      // A changed assignment is safe to refresh. An unconfirmed receipt
      // must not silently replace the card the helper just acted on.
      const code = (err as { data?: { code?: string } } | null)?.data?.code;
      if (code === 'ASSIGNMENT_CHANGED' || code === 'COMPLETION_CHANGED') loadBids();
      toast.error(err instanceof Error ? err.message : 'Reopen the task to check whether completion was saved.');
    }
  };

  const filteredBids = bids.filter(bid => {
    if (filter !== 'all' && bid.status !== filter) return false;
    return matchesTyped(search, bid.gig?.title || bid.gig_title, bid.gig?.description);
  });

  const stats = {
    all: bids.length,
    pending: bids.filter(b => b.status === 'pending').length,
    accepted: bids.filter(b => b.status === 'accepted').length,
    rejected: bids.filter(b => b.status === 'rejected').length,
    countered: bids.filter(b => b.status === 'countered').length,
    withdrawn: bids.filter(b => b.status === 'withdrawn').length,
    expired: bids.filter(b => b.status === 'expired').length,
  };

  // What the tasks they have now pay: work marked done still counts until its poster has confirmed it, and one that was called off pays nothing more.
  const totalEarnings = bids
    .filter(b => b.status === 'accepted' && (['assigned', 'in_progress'].includes(b.gig?.status ?? '') || (b.gig?.status === 'completed' && b.gig.owner_confirmed_at === null)))
    .reduce((sum, b) => {
      const amt = Number(b.amount ?? b.bid_amount ?? 0);
      return sum + (Number.isFinite(amt) ? amt : 0);
    }, 0);

  return (
    <div className="min-h-[calc(100vh-64px)]">
      <main className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-6">
        <ListArchetype<GigBidWithUser>
          title={<span className="inline-flex items-center gap-2">My bids{session.active && <ProBadge />}</span>}
          subtitle={loadFailedMessage ? undefined : `${stats.pending} pending${stats.countered ? ` · ${stats.countered} countered` : ''} · $${totalEarnings} potential earnings`}
          primaryAction={{ label: 'Browse tasks', onClick: () => router.push('/app/gigs') }}
          secondaryActions={[{ label: 'Insights', onClick: () => router.push('/app/insights/tasks?view=did') }]}
          headerFilters={
            <SearchInput
              value={search}
              onChange={setSearch}
              placeholder="Search your bids…"
              className="max-w-sm"
            />
          }
          renderHeader={() => loadFailedMessage ? null : (
            <>
              {fetchError && <ErrorState message={fetchError} onRetry={retryBids} />}

              <AskedOfYou />

              {/* Summary cards */}
              <div className="grid grid-cols-2 md:grid-cols-4 gap-4 mb-6">
                <SummaryCard label="Total bids" value={stats.all} tone="neutral" />
                <SummaryCard label="Pending" value={stats.pending} tone="warning" />
                <SummaryCard label="Accepted" value={stats.accepted} tone="info" />
                <SummaryCard label="Potential earnings, before fees" value={`$${totalEarnings}`} tone="success" />
              </div>

              {/* Filter pills */}
              <div className="flex flex-wrap gap-3">
                <StatPill label="All" count={stats.all} active={filter === 'all'} onClick={() => setFilter('all')} />
                <StatPill label="Pending" count={stats.pending} active={filter === 'pending'} onClick={() => setFilter('pending')} color="amber" />
                <StatPill label="Countered" count={stats.countered} active={filter === 'countered'} onClick={() => setFilter('countered')} color="purple" />
                <StatPill label="Accepted" count={stats.accepted} active={filter === 'accepted'} onClick={() => setFilter('accepted')} color="teal" />
                <StatPill label="Rejected" count={stats.rejected} active={filter === 'rejected'} onClick={() => setFilter('rejected')} color="red" />
                <StatPill label="Withdrawn" count={stats.withdrawn} active={filter === 'withdrawn'} onClick={() => setFilter('withdrawn')} color="gray" />
                <StatPill label="Expired" count={stats.expired} active={filter === 'expired'} onClick={() => setFilter('expired')} color="gray" />
              </div>
            </>
          )}
          loading={loading}
          loadingSlot={<LoadingSkeleton variant="gig-card" count={3} />}
          rows={filteredBids}
          rowSpacing={4}
          keyExtractor={(bid) => bid.id}
          renderRow={(bid) => (
            <BidCard
              bid={bid}
              onViewGig={() => handleViewGig(bid.gig_id || bid.gig?.id)}
              onWithdraw={() => openWithdrawModal(bid.gig_id || bid.gig?.id, bid.id)}
              onAcceptCounter={() => handleAcceptCounter(bid.gig_id || bid.gig?.id, bid.id, (bid as unknown as Pick<api.deals.ScopedBid, 'counter_include'>).counter_include)}
              onDeclineCounter={() => handleDeclineCounter(bid.gig_id || bid.gig?.id, bid.id)}
              onStartWork={() => handleStartWork(bid)}
              onMarkCompleted={() => handleMarkCompleted(bid)}
            />
          )}
          emptyState={{
            icon: Mailbox,
            headline: filter === 'all' ? 'No bids placed yet' : `No ${filter} bids`,
            subcopy: 'Browse tasks and place your first bid.',
            tone: 'personal',
            ctaLabel: 'Browse tasks',
            onCtaClick: () => router.push('/app/gigs'),
          }}
          renderEmpty={loadFailedMessage ? () => (
            <div role="alert">
              <ErrorState message={loadFailedMessage} onRetry={retryBids} />
            </div>
          ) : undefined}
        />
      </main>

      {/* Withdraw modal */}
      {session.active && withdrawModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40" onClick={closeWithdrawModal}>
          <div
            className="bg-app-surface rounded-2xl shadow-2xl max-w-md w-full mx-4 overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-6 py-5 border-b border-app-border-subtle">
              <h3 className="text-lg font-semibold text-app-text">Withdraw Bid</h3>
              <p className="text-sm text-app-text-secondary mt-1">What happened? This helps us improve the experience.</p>
            </div>

            <div className="px-6 py-4 space-y-2">
              {WITHDRAW_REASONS.map((r) => (
                <button
                  key={r.value}
                  onClick={() => setWithdrawReason(r.value)}
                  className={`w-full flex items-center gap-3 px-4 py-3 rounded-xl border-2 transition text-left ${
                    withdrawReason === r.value
                      ? 'border-primary-500 bg-primary-50'
                      : 'border-app-border hover:border-app-border'
                  }`}
                >
                  <r.icon className="w-5 h-5" />
                  <span className="font-medium text-app-text">{r.label}</span>
                </button>
              ))}
            </div>

            <div className="px-6 py-4 bg-amber-50 border-t border-amber-100">
              <p className="text-sm text-amber-800">
                After withdrawing, you can re-bid after a 5-minute cooldown.
              </p>
            </div>

            <div className="px-6 py-4 flex gap-3 justify-end border-t border-app-border-subtle">
              <button
                onClick={closeWithdrawModal}
                className="px-4 py-2 text-app-text-strong hover:bg-app-hover rounded-lg font-medium"
              >
                Cancel
              </button>
              <button
                onClick={handleWithdrawBid}
                disabled={withdrawing}
                className="px-5 py-2 bg-red-600 text-white rounded-lg hover:bg-red-700 font-medium disabled:opacity-50"
              >
                {withdrawing ? 'Withdrawing…' : 'Withdraw Bid'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

/* ─── Summary Card ─── */
function SummaryCard({
  label,
  value,
  tone = 'neutral',
}: {
  label: string;
  value: string | number;
  tone?: 'neutral' | 'warning' | 'info' | 'success';
}) {
  const toneCls: Record<string, string> = {
    neutral: 'border-app-border text-app-text',
    warning: 'border-app-warning-light text-app-warning',
    info: 'border-app-info-light text-app-info',
    success: 'border-app-success-light text-app-success',
  };
  return (
    <div className={`bg-app-surface rounded-xl border ${toneCls[tone]} p-4`}>
      <p className="text-sm text-app-text-secondary">{label}</p>
      <p className={`text-2xl font-bold ${tone === 'neutral' ? 'text-app-text' : ''}`}>
        {value}
      </p>
    </div>
  );
}

/* ─── Stat Pill ─── */
function StatPill({
  label, count, active, onClick, color = 'gray',
}: {
  label: string; count: number; active: boolean; onClick: () => void; color?: string;
}) {
  if (count === 0 && !active && label !== 'All') return null;

  const colorMap: Record<string, string> = {
    amber: 'bg-amber-100 text-amber-700',
    teal: 'bg-teal-100 text-teal-700',
    red: 'bg-red-100 text-red-700',
    purple: 'bg-purple-100 text-purple-700',
    gray: 'bg-app-surface-sunken text-app-text-secondary',
  };

  return (
    <button
      onClick={onClick}
      className={`px-4 py-2 rounded-full text-sm font-medium transition flex items-center gap-2 ${
        active
          ? 'bg-gray-900 text-white shadow-sm'
          : 'bg-app-surface border border-app-border text-app-text-strong hover:border-app-border'
      }`}
    >
      {label}
      <span className={`px-1.5 py-0.5 rounded-full text-xs font-bold ${active ? 'bg-glass/20 text-white' : colorMap[color] || colorMap.gray}`}>
        {count}
      </span>
    </button>
  );
}

/* ─── Expiry Countdown ─── */
function ExpiryCountdown({ expiresAt }: { expiresAt: string }) {
  const [timeLeft, setTimeLeft] = useState('');

  useEffect(() => {
    const update = () => {
      const diff = new Date(expiresAt).getTime() - Date.now();
      if (diff <= 0) { setTimeLeft('Expired'); return; }
      const h = Math.floor(diff / 3600000);
      const m = Math.floor((diff % 3600000) / 60000);
      if (h > 24) {
        setTimeLeft(`${Math.floor(h / 24)}d ${h % 24}h`);
      } else if (h > 0) {
        setTimeLeft(`${h}h ${m}m`);
      } else {
        setTimeLeft(`${m}m`);
      }
    };
    update();
    const interval = setInterval(update, 60000);
    return () => clearInterval(interval);
  }, [expiresAt]);

  if (!timeLeft) return null;

  const isUrgent = new Date(expiresAt).getTime() - Date.now() < 3600000; // < 1h

  return (
    <span className={`inline-flex items-center gap-1 text-xs font-medium ${isUrgent ? 'text-red-600' : 'text-app-text-secondary'}`}>
      <svg className="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 8v4l3 3m6-3a9 9 0 11-18 0 9 9 0 0118 0z" />
      </svg>
      {timeLeft === 'Expired' ? 'Expired' : `Expires in ${timeLeft}`}
    </span>
  );
}

/* ─── Bid Card ─── */
function BidCard({
  bid, onViewGig, onWithdraw, onAcceptCounter, onDeclineCounter, onStartWork, onMarkCompleted,
}: {
  bid: GigBidWithUser;
  onViewGig: () => void;
  onWithdraw: () => void;
  onAcceptCounter: () => void;
  onDeclineCounter: () => void;
  onStartWork: () => void;
  onMarkCompleted: () => void;
}) {
  const StatusIcon = ({ status }: { status: string }) => {
    const icons: Record<string, typeof Clock> = {
      pending: Clock, accepted: CheckCircle, rejected: XCircle, withdrawn: Ban,
      expired: Hourglass, countered: Handshake,
    };
    const Icon = icons[status] || Bell;
    return <Icon className="w-3.5 h-3.5" />;
  };

  const gig = bid.gig || {};
  const gigTitle = gig.title || bid.gig_title || 'Untitled Gig';
  const gigStatus = gig.status || '';
  // What a counter also asks for, and whether the task changed since (`gig_scope`): missing on a bid without a list.
  const scoped = bid as unknown as Pick<api.deals.ScopedBid, 'counter_include' | 'scope_outdated' | 'badge'>;
  /** Its time ran out, or the task went on without it: nobody waits any more, and there is nothing to withdraw. */
  const over = ['ended', 'canceled'].includes(scoped.badge?.key ?? '');

  return (
    <div className="bg-app-surface rounded-xl border border-app-border p-6 hover:shadow-md transition shadow-sm">
      {/* Header */}
      <div className="flex items-start justify-between mb-3">
        <div className="flex-1">
          <div className="flex items-center gap-3 mb-1">
            <h3 className="text-lg font-semibold text-app-text">{gigTitle}</h3>
            {scoped.badge ? <Badge badge={scoped.badge} /> : <span className={`px-2.5 py-0.5 rounded-full text-xs font-semibold flex items-center gap-1 ${statusClasses(BID_STATUS, bid.status)}`}>
              <StatusIcon status={bid.status} />
              <span>{bid.status === 'pending_payment' ? 'BEING BOOKED' : (bid.status || 'pending').toUpperCase()}</span>
            </span>}
          </div>

          {gig.description && (
            <p className="text-app-text-secondary text-sm mb-2 line-clamp-2">{gig.description}</p>
          )}

          {bid.message && (
            <div className="bg-app-surface-raised p-2.5 rounded-lg mb-2">
              <p className="text-sm text-app-text-strong">Your message: &ldquo;{bid.message}&rdquo;</p>
            </div>
          )}

          <div className="flex items-center flex-wrap gap-3 text-sm text-app-text-secondary">
            <span>Bid {timeAgo(bid.created_at || bid.createdAt)}</span>
            <span className="text-gray-300">•</span>
            <span className="font-semibold text-green-600 text-base">${bid.amount || bid.bid_amount}</span>
            {bid.proposed_time && (
              <>
                <span className="text-gray-300">•</span>
                <span className="inline-flex items-center gap-1"><CalendarDays className="w-3.5 h-3.5" /> {bid.proposed_time}</span>
              </>
            )}
            {bid.expires_at && bid.status === 'pending' && (
              <>
                <span className="text-gray-300">•</span>
                <ExpiryCountdown expiresAt={bid.expires_at} />
              </>
            )}
          </div>
        </div>
      </div>

      {/* Status-specific messages */}
      {bid.status === 'pending' && (!scoped.badge || scoped.badge.key === 'sent') && (
        <div className="bg-amber-50 border border-amber-200 rounded-lg p-3 mb-3">
          <p className="text-sm text-amber-800 inline-flex items-center gap-1"><Clock className="w-4 h-4" /> Waiting for poster to review your bid</p>
        </div>
      )}

      {scoped.scope_outdated && !over && ['pending', 'countered'].includes(bid.status) ? (
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-amber-300 bg-amber-50 p-3" data-testid="myBids.outdated">
          <p className="text-sm font-semibold text-app-warning">The task changed. Check your bid.</p>
          <button type="button" onClick={onViewGig} className="min-h-[44px] rounded-lg px-3 text-sm font-semibold text-primary-600 hover:underline">Check it</button>
        </div>
      ) : null}

      {bid.status === 'countered' && bid.counter_status === 'pending' && (
        <div className="bg-purple-50 border border-purple-200 rounded-lg p-4 mb-3">
          <div className="flex items-start gap-3">
            <Handshake className="w-6 h-6 text-purple-600 flex-shrink-0" />
            <div className="flex-1">
              <p className="font-semibold text-purple-900 mb-1">Counter-offer received!</p>
              <p className="text-sm text-purple-800 mb-2">
                The poster countered your <span className="font-medium">${bid.bid_amount}</span> bid with{' '}
                <span className="font-bold text-purple-900">${bid.counter_amount}</span>
              </p>
              {bid.counter_message && (
                <p className="text-sm text-purple-700 italic mb-3">&ldquo;{bid.counter_message}&rdquo;</p>
              )}
              {scoped.counter_include?.length ? <p className="text-sm text-purple-800 mb-3">They also ask you to: <span className="font-medium">{scoped.counter_include.map((item) => item.label).join(' · ')}</span></p> : null}
              <div className="flex gap-2">
                <button
                  onClick={onAcceptCounter}
                  className="px-4 py-1.5 bg-purple-600 text-white rounded-lg hover:bg-purple-700 text-sm font-medium"
                >
                  Accept ${bid.counter_amount}
                </button>
                <button
                  onClick={onDeclineCounter}
                  className="px-4 py-1.5 border border-purple-300 text-purple-700 rounded-lg hover:bg-purple-100 text-sm font-medium"
                >
                  Decline
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {bid.status === 'accepted' && gigStatus === 'cancelled' && (
        <div className="bg-app-surface-raised border border-app-border rounded-lg p-3 mb-3">
          <p className="text-sm text-app-text-secondary">
            <Ban className="w-4 h-4 inline-block" /> This task was called off. There is nothing left to do.
          </p>
        </div>
      )}

      {bid.status === 'accepted' && gigStatus !== 'cancelled' && (
        <div className="bg-teal-50 border border-teal-200 rounded-lg p-3 mb-3">
          <p className="text-sm text-teal-800">
            <PartyPopper className="w-4 h-4 inline-block" />{' '}
            {gigStatus === 'completed' ? 'You did this task.' : 'Congratulations! Your bid was accepted.'}
            {gigStatus === 'assigned' && ' Click "Start Work" when you\'re ready!'}
            {gigStatus === 'in_progress' && ' Mark as complete when you\'re done.'}
          </p>
        </div>
      )}

      {bid.status === 'rejected' && (
        <div className="bg-red-50 border border-red-200 rounded-lg p-3 mb-3">
          <p className="text-sm text-red-800 inline-flex items-center gap-1"><XCircle className="w-4 h-4" /> Your bid was not accepted. Keep trying on other gigs!</p>
        </div>
      )}

      {bid.status === 'withdrawn' && (
        <div className="bg-app-surface-raised border border-app-border rounded-lg p-3 mb-3">
          <p className="text-sm text-app-text-secondary">
            <Ban className="w-4 h-4 inline-block" /> You withdrew this bid{bid.withdrawal_reason ? ` (${bid.withdrawal_reason.replace('_', ' ')})` : ''}.
          </p>
        </div>
      )}

      {bid.status === 'expired' && (
        <div className="bg-app-surface-raised border border-app-border rounded-lg p-3 mb-3">
          <p className="text-sm text-app-text-secondary inline-flex items-center gap-1"><Hourglass className="w-4 h-4" /> This bid expired. You can place a new bid if the gig is still open.</p>
        </div>
      )}

      {/* Actions */}
      <div className="flex flex-wrap gap-2">
        <button
          onClick={onViewGig}
          className="px-4 py-2 bg-primary-600 text-white rounded-lg hover:bg-primary-700 font-medium text-sm"
        >
          View Gig
        </button>

        {/* While somebody pays, only where the server says that it still goes. */}
        {(['pending', 'countered'].includes(bid.status) || (bid.status === 'pending_payment' && bid.can_withdraw)) && !over && (
          <button
            onClick={onWithdraw}
            className="px-4 py-2 border border-red-300 text-red-700 rounded-lg hover:bg-red-50 font-medium text-sm"
          >
            Withdraw Bid
          </button>
        )}

        {bid.status === 'accepted' && gigStatus === 'assigned' && (
          <button
            onClick={onStartWork}
            className="px-4 py-2 bg-blue-600 text-white rounded-lg hover:bg-blue-700 font-medium text-sm"
          >
            <Rocket className="w-4 h-4" /> Start Work
          </button>
        )}

        {bid.status === 'accepted' && gigStatus === 'in_progress' && (
          <button
            onClick={onMarkCompleted}
            className="px-4 py-2 bg-green-700 text-white rounded-lg hover:bg-green-800 font-medium text-sm"
          >
            <CheckSquare className="w-4 h-4" /> Mark Complete
          </button>
        )}
      </div>
    </div>
  );
}
