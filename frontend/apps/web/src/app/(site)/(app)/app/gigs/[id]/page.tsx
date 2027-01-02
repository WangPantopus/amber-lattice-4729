// @ts-nocheck
'use client';

import InsightsLink from '@/components/insights/InsightsLink';
import { useGigListSession } from '@/hooks/useGigListSession';
import { useBusinessGigAccess } from '@/hooks/useBusinessGigAccess';
import { usePaymentRedirectCleanup } from '@/hooks/usePaymentRedirectCleanup';

import { useCallback, useEffect, useRef, useState } from 'react';
import { useParams, useRouter, useSearchParams } from 'next/navigation';
import dynamic from 'next/dynamic';
// The mini map below renders react-leaflet directly, so it brings Leaflet's stylesheet itself.
import 'leaflet/dist/leaflet.css';
import Image from 'next/image';
import { FileText, Lock, CircleDot } from 'lucide-react';
import * as api from '@pantopus/api';
import { getAuthToken } from '@pantopus/api';
import { useBadges } from '@/contexts/BadgeContext';
import ErrorBoundary from '@/components/ui/ErrorBoundary';
import ErrorState from '@/components/ui/ErrorState';
import { pushSignal } from '@/lib/signal-buffer';
import PaymentStatusBadge from '@/components/payments/PaymentStatusBadge';
import UserAvatarLink from '@/components/user/UserAvatarLink';
import UserIdentityLink from '@/components/user/UserIdentityLink';
import GigTimeline from '@/components/gig-detail/GigTimeline';
import { gigChatHref } from '@/components/gig-detail/gigChatHref';
import MediaLightbox from '@/components/gig-detail/MediaLightbox';
import DetailRow from '@/components/gig-detail/DetailRow';
import TaskInquiry from '@/components/gig-detail/TaskInquiry';
import SeenByBusinesses from '@/components/gig-detail/SeenByBusinesses';
import QASection from '@/components/gig-detail/QASection';
import ChangeOrdersSection from '@/components/gig-detail/ChangeOrdersSection';
import BidPanel from '@/components/gig-detail/BidPanel';
import InstantAcceptButton from '@/components/gig-detail-v2/InstantAcceptButton';
import OffersPanel from '@/components/gig-detail/OffersPanel';
import SetPriceOffer from '@/components/gigs/SetPriceOffer';
import OfferPicks from '@/components/gigs/OfferPicks';
import NewPrice from '@/components/gigs/NewPrice';
import CompletionFlow, { type CompletionFlowHandle } from '@/components/gig-detail/CompletionFlow';
import GigStopRecoveryEntry from '@/components/gig-detail/GigStopRecoveryEntry';
import GigHeader from '@/components/gig-detail/GigHeader';
import { useGigScope } from '@/lib/takenCareOf';
import JobRows from '@/components/deals/JobRows';
import AutomaticBooking from '@/components/deals/hold/AutomaticBooking';
import PosterCard from '@/components/deals/PosterCard';
import ScopedBid from '@/components/deals/ScopedBid';
import ToYourBid from '@/components/deals/ToYourBid';
import { addressComes, whenText } from '@/components/deals/times';
import { NobodyTook, untilText, useReadAt } from '@/components/gig-detail/NeedNowEnd';
import { bidGigOf } from '@/components/deals/bid';
import { bidsPath } from '@/components/deals/paths';
import PaymentSection, { HoldNote } from '@/components/gig-detail/PaymentSection';
import TaskAnswers from '@/components/gig-detail/TaskAnswers';
import { launchFeatures } from '@/lib/featureFlags';
import { formatTimeAgo as timeAgo } from '@pantopus/ui-utils';
import type { GigWithDetails, UserProfile } from '@pantopus/types';
import { chosenUsername } from '@pantopus/utils';
import { fetchMe } from '@/lib/me';
import ShareButton from '@/components/chat/send/ShareButton';
import NewTime from '@/components/gig-detail/NewTime';
import PayoutSetupCard from '@/components/payments/PayoutSetupCard';
import { buildGigShareUrl } from '@pantopus/utils';

// ─── Lazy Leaflet mini map (SSR-disabled) ───────────────────────────
// Same pattern as gigs-v2/[id]/page.tsx — dynamically imports react-leaflet only on the client.
// Owners get the exact coords; non-owners get the backend-jittered approx coords (~500m grid),
// so the same component naturally renders the right level of precision per viewer.
const MiniMap = dynamic(
  () =>
    import('react-leaflet').then(({ MapContainer, TileLayer, Marker, Circle }) => {
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      const L = require('leaflet') as typeof import('leaflet');
      const icon = new L.Icon({
        iconUrl: '/leaflet/marker-icon.png',
        iconRetinaUrl: '/leaflet/marker-icon-2x.png',
        shadowUrl: '/leaflet/marker-shadow.png',
        iconSize: [25, 41],
        iconAnchor: [12, 41],
      });
      return function MiniMapInner({ lat, lng, isApprox }: { lat: number; lng: number; isApprox: boolean }) {
        return (
          <MapContainer
            center={[lat, lng]}
            zoom={isApprox ? 13 : 15}
            // Full interactivity — let the user explore to figure out where this is.
            scrollWheelZoom
            dragging
            doubleClickZoom
            zoomControl
            // Compact attribution in the corner — required by the OSM tile usage policy.
            attributionControl
            style={{ height: '100%', width: '100%', borderRadius: '0.75rem' }}
          >
            <TileLayer
              url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png"
              attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>'
            />
            {isApprox ? (
              <Circle
                center={[lat, lng]}
                radius={500}
                pathOptions={{ color: '#0284c7', weight: 2, fillColor: '#0284c7', fillOpacity: 0.15 }}
              />
            ) : (
              <Marker position={[lat, lng]} icon={icon} />
            )}
          </MapContainer>
        );
      };
    }),
  { ssr: false }
);

/** Common shape for poster/creator nested objects from backend variants. */
interface GigActorSummary {
  [key: string]: unknown;
  displayName?: string | null;
  handle?: string | null;
  href?: string | null;
  avatarUrl?: string | null;
  locality?: { city?: string | null; state?: string | null } | null;
  id?: string;
  account_type?: string;
  username?: string;
  firstName?: string;
  lastName?: string;
  first_name?: string;
  last_name?: string;
  name?: string;
  profile_picture_url?: string;
  /** Some serializers / clients use alternate keys */
  avatar_url?: string;
  profilePicture?: string;
  city?: string;
  state?: string;
}

/**
 * Extended gig record covering all backend variants (snake_case, camelCase, nested).
 * Extends GigWithDetails with additional optional fields the backend may return.
 */
interface GigFullRecord extends GigWithDetails {
  scope_version?: number;
  [key: string]: unknown;
  user_id?: string;
  poster_user_id?: string;
  /** List-style gig payloads sometimes carry poster art at the root */
  poster_profile_picture_url?: string | null;
  accepted_by?: string | null;
  acceptedBy?: string | null;
  creator_id?: string;
  creator?: GigActorSummary | null;
  Creator?: GigActorSummary | null;
  user?: GigActorSummary | null;
  User?: GigActorSummary | null;
  is_anonymous?: boolean;
  anonymous?: boolean;
  post_as_anonymous?: boolean;
  postAnonymously?: boolean;
  createdAt?: string;
  attachments?: string[];
  media_urls?: string[];
  photos?: string[];
  viewer_has_saved?: boolean;
}

interface GigMediaItem {
  id?: string;
  file_url?: string;
  url?: string;
  file_name?: string;
  mime_type?: string;
}

export default function GigDetailsPage() {
  usePaymentRedirectCleanup();
  const { id } = useParams<{ id: string }>();
  return <GigDetails key={id} gigId={id} />;
}

function GigDetails({ gigId }: { gigId: string }) {
  const router = useRouter();
  const searchParams = useSearchParams();
  const { socket, connected: socketConnected } = useBadges();
  const { isCurrent, active: sessionActive, retired } = useGigListSession();
  const detailRead = useRef(0);

  // Undefined until the latest initial read settles. Null is an authoritative absence or error.
  const [gig, setGig] = useState<GigFullRecord | null>();
  const [refundReturned, setRefundReturned] = useState(false);
  const [holdNote, setHoldNote] = useState<string | null>(null);
  const [user, setUser] = useState<UserProfile | null>(null);
  const [loading, setLoading] = useState(true);
  // A load that failed for any reason but "not found": the page can't say the task is gone.
  const [detailFailed, setDetailFailed] = useState(false);

  // Media gallery state
  const [gigMedia, setGigMedia] = useState<GigMediaItem[]>([]);
  const [mediaLoading, setMediaLoading] = useState(false);
  const [lightboxIndex, setLightboxIndex] = useState<number | null>(null);

  const completionRef = useRef<CompletionFlowHandle>(null);

  // Refresh offers after local mutations as well as socket bid events.
  const [offersRefreshKey, setOffersRefreshKey] = useState(0);
  const [hasOffers, setHasOffers] = useState(false);

  // ---------- Loaders ----------
  useEffect(() => {
    if (!retired) void init();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [gigId, isCurrent, retired]);

  const init = async () => {
    const token = getAuthToken();
    if (!token) {
      router.push('/login');
      return;
    }
    if (!isCurrent()) return;
    setLoading(true);
    setGig(undefined);
    // A socket refresh can supersede this read before the viewer and media arrive.
    void loadGigDetails();
    try {
      await Promise.all([loadCurrentUser(), loadGigMedia()]);
    } finally {
      if (isCurrent()) setLoading(false);
    }
  };

  const loadCurrentUser = async () => {
    try {
      const userData = await fetchMe();
      if (isCurrent()) setUser(userData as UserProfile);
    } catch (err) {
      if (!isCurrent()) return;
      console.error('Failed to load user:', err);
      setUser(null);
    }
  };

  const loadGigDetails = useCallback(async () => {
    if (!isCurrent()) return;
    const read = ++detailRead.current;
    const current = () => isCurrent() && read === detailRead.current;
    try {
      const gigData = await api.gigs.getGigById(gigId);
      if (!current()) return;
      if (gigData?.id !== gigId) throw new Error('Unexpected task response');
      // Replace the whole task: a release or reassignment can remove the previous worker's update.
      setGig(gigData as GigFullRecord);
      setDetailFailed(false);
    } catch (err) {
      if (!current()) return;
      console.error('Failed to load gig:', err);
      setGig(null);
      setDetailFailed((err as { statusCode?: number })?.statusCode !== 404);
    }
  }, [gigId, isCurrent]);

  const loadGigMedia = async () => {
    setMediaLoading(true);
    try {
      const result = await api.upload.getGigMedia(gigId);
      if (isCurrent()) setGigMedia(result.media ?? []);
    } catch {
      if (isCurrent()) setGigMedia([]);
    } finally {
      if (isCurrent()) setMediaLoading(false);
    }
  };

  // ---------- Derived ----------
  const currentUserId = user?.id;

  // GET /api/gigs/:id names a business poster as a business identity (`creator.type`), with no account_type.
  const canManageGigAsBusinessMember = useBusinessGigAccess(
    currentUserId, gig?.user_id || gig?.poster_user_id || gig?.poster_id,
    gig?.creator?.type === 'business', gig,
  );

  const gigStatus = String(gig?.status ?? '');
  const isAssigned = gigStatus === 'assigned';
  const isInProgress = gigStatus === 'in_progress';

  const acceptedBy = gig?.accepted_by ?? gig?.acceptedBy ?? null;
  const iAmWorker = Boolean(currentUserId && acceptedBy === currentUserId);

  const isPoster = Boolean(
    currentUserId &&
      gig &&
      ((gig.user_id === currentUserId) ||
        (gig.poster_user_id === currentUserId) ||
        (gig.poster_id === currentUserId) ||
        (gig.creator_id === currentUserId) ||
        (gig.creator?.id === currentUserId))
  );
  // A business's owner and staff manage its task as the business. Reviews, tips and change requests stay with the
  // poster's own account and the worker, as on the server, and they see the exact address only when it's sent.
  const asBusiness = !isPoster && canManageGigAsBusinessMember;
  const isMyGig = isPoster || asBusiness;

  const budget = gig?.price || gig?.budget_min || 0;
  const setPrice = gig?.price_style === 'set_price';
  const needNow = gig?.price_style === 'need_now';
  useReadAt(needNow && gigStatus === 'open' ? gig?.deadline : null, loadGigDetails);
  const newPriceHere = setPrice || gig?.price_style === 'need_now';
  // What the job includes, a bid's answers and Compare bids (`gig_scope`). A task from before has no list and works as it did.
  const scope = useGigScope().on;
  /** Whom Pantopus asks this poster's bank for by itself, right now. */
  const [askedBid, setAskedBid] = useState<api.deals.ComparedBid | null | undefined>(undefined);
  const asked = scope && isMyGig && gigStatus === 'open' && gig?.price_style !== 'need_now' ? askedBid : null;
  const scoped = scope && Array.isArray(gig?.requirements) && gig?.price_style !== 'need_now';
  const budgetMax = gig?.budget_max;
  const paymentStatusFromGig = String(gig?.payment_status || 'none');

  // Magic-task posts include the AI's suggested budget range under ai_draft_json.
  // Surface it as a "suggested" range so helpers see what the poster expects.
  const aiBudgetRange = (() => {
    const ai = (gig as { ai_draft_json?: { budget_range?: { min?: number; max?: number } | null } } | null)
      ?.ai_draft_json;
    const range = ai?.budget_range;
    if (!range) return null;
    const min = Number(range.min);
    const max = Number(range.max);
    if (!Number.isFinite(min) || !Number.isFinite(max) || max < min) return null;
    return { min: Math.round(min), max: Math.round(max) };
  })();
  const payTypeIsOffers = ((gig as { pay_type?: string } | null)?.pay_type ?? 'fixed') === 'offers';
  // Until a bid is accepted, an offers-priced task's stored price is only the database floor ($1).
  const openToOffers = payTypeIsOffers && !acceptedBy;

  const poster = (gig?.creator ?? gig?.Creator ?? gig?.user ?? gig?.User ?? gig?.poster ?? null) as GigActorSummary | null;
  const isAnonymousPoster =
    Boolean(gig?.is_anonymous ?? gig?.anonymous ?? gig?.post_as_anonymous ?? gig?.postAnonymously) ||
    !poster;
  const posterDisplayName = isAnonymousPoster
    ? 'Anonymous'
    : poster?.displayName || chosenUsername(poster?.handle) || 'Anonymous';
  const posterInitial = isAnonymousPoster
    ? '?'
    : (posterDisplayName.trim()[0] || '?').toUpperCase();
  const gigCreatedAt = gig?.created_at || gig?.createdAt;
  const posterUserId = poster?.id || null;
  const posterUsername = !isAnonymousPoster && typeof poster?.handle === 'string' &&
    poster.handle && !poster.handle.startsWith('/') && poster.href === `/${poster.handle}`
    ? poster.handle
    : null;
  const posterAvatar = !isAnonymousPoster && typeof poster?.avatarUrl === 'string' &&
    poster.avatarUrl.trim().length > 0 ? poster.avatarUrl.trim() : null;

  // Auto-open cancel modal if ?action=cancel
  useEffect(() => {
    if (searchParams.get('action') === 'cancel' && gig && !loading) {
      completionRef.current?.openCancelModal();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [gig, loading]);

  // Real-time updates via Socket.IO (replaces 12s polling)
  useEffect(() => {
    if (!gigId || !socket || !sessionActive) return;
    // A reconnect creates a new room membership. Reread changes missed
    // between the initial request and joining, or during a disconnect.
    const join = () => {
      if (!isCurrent()) return;
      socket.emit('gig:join', { gigId });
      void loadGigDetails();
    };
    socket.on('connect', join);
    if (socket.connected) join();
    return () => {
      socket.off('connect', join);
      if (socket.connected) socket.emit('gig:leave', { gigId });
    };
  }, [gigId, socket, sessionActive, isCurrent, loadGigDetails]);

  useEffect(() => {
    if (!gigId || !socket || !sessionActive) return;

    const onStatusChange = () => { void loadGigDetails(); setOffersRefreshKey((k) => k + 1); };
    const onBidUpdate = () => { void loadGigDetails(); setOffersRefreshKey((k) => k + 1); };
    const onBidAccepted = () => { void loadGigDetails(); setOffersRefreshKey((k) => k + 1); };
    const onPaymentUpdate = () => void loadGigDetails();
    const onCompletionUpdate = () => void loadGigDetails();
    const onQaUpdate = () => void loadGigDetails();

    const onWorkerAck = (event: { gigId?: string }) => {
      if (event?.gigId === gigId) void loadGigDetails();
    };
    socket.on('gig:worker-ack', onWorkerAck);
    socket.on('gig:status-change', onStatusChange);
    socket.on('gig:bid-update', onBidUpdate);
    socket.on('gig:bid-accepted', onBidAccepted);
    socket.on('gig:payment-update', onPaymentUpdate);
    socket.on('gig:completion-update', onCompletionUpdate);
    socket.on('gig:qa-update', onQaUpdate);

    return () => {
      socket.off('gig:worker-ack', onWorkerAck);
      socket.off('gig:status-change', onStatusChange);
      socket.off('gig:bid-update', onBidUpdate);
      socket.off('gig:bid-accepted', onBidAccepted);
      socket.off('gig:payment-update', onPaymentUpdate);
      socket.off('gig:completion-update', onCompletionUpdate);
      socket.off('gig:qa-update', onQaUpdate);
    };
  }, [gigId, socket, sessionActive, loadGigDetails]);

  // Fallback: poll every 60s when socket is disconnected
  useEffect(() => {
    if (!gigId || !currentUserId || socketConnected || !sessionActive) return;
    const timer = setInterval(() => {
      if (typeof document !== 'undefined' && document.visibilityState !== 'visible') return;
      void loadGigDetails();
    }, 60000);
    return () => clearInterval(timer);
  }, [gigId, currentUserId, socketConnected, sessionActive, loadGigDetails]);

  // After the owner confirms, read whether the viewer already reviewed this task so the
  // timeline's Reviewed step completes instead of asking again. A failed read keeps the ask;
  // the review page itself says "You already reviewed this gig".
  const [myReviewAt, setMyReviewAt] = useState<string | null>(null);
  const ownerConfirmedAt = gig?.owner_confirmed_at || null;
  useEffect(() => {
    if (!gigId || !currentUserId || !ownerConfirmedAt || !(isMyGig || iAmWorker)) { setMyReviewAt(null); return; }
    let active = true;
    api.reviews.getGigReviews(gigId)
      .then((res) => {
        const mine = (res?.reviews || []).find((r) => String(r.reviewer_id) === String(currentUserId));
        if (active) setMyReviewAt(mine?.created_at || null);
      })
      .catch(() => { if (active) setMyReviewAt(null); });
    return () => { active = false; };
  }, [gigId, currentUserId, ownerConfirmedAt, isMyGig, iAmWorker]);

  // ── Dwell time tracking for affinity signals ──
  const mountTimeRef = useRef<number>(Date.now());
  useEffect(() => {
    mountTimeRef.current = Date.now();
    const category = gig?.category;
    return () => {
      if (!gigId || !category) return;
      const dwellMs = Date.now() - mountTimeRef.current;
      pushSignal({
        gig_id: gigId,
        category,
        dwell_ms: dwellMs,
        timestamp: new Date().toISOString(),
      });
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [gigId, gig?.category]);

  const handleOpenGigChat = async () => {
    try {
      const href = gigChatHref(await api.gigs.getGigChatRoom(gigId));
      if (!href) {
        const { toast } = await import('@/components/ui/toast-store');
        toast.info('There’s no chat for this task yet.');
        return;
      }
      router.push(href);
    } catch (err: unknown) {
      console.error('Open gig chat failed:', err);
      const { toast } = await import('@/components/ui/toast-store');
      toast.error(err instanceof Error ? err.message : 'Failed to open chat');
    }
  };

  const handleRefresh = () => {
    setOffersRefreshKey((key) => key + 1);
    void loadGigDetails();
  };

  // ---------- Media Gallery Helpers ----------
  const allMediaUrls: { url: string; type: 'image' | 'document'; name: string }[] = (() => {
    if (!gig) return [];
    const seen = new Set<string>();
    const items: { url: string; type: 'image' | 'document'; name: string }[] = [];

    const attachmentCandidates = [
      gig.attachments,
      gig.media_urls,
      gig.photos,
      gig.image_urls,
    ];
    attachmentCandidates
      .flatMap((list) => (Array.isArray(list) ? list : []))
      .forEach((entry: string | Record<string, any>) => {
        const raw = typeof entry === 'string' ? entry.trim() : (String(entry?.url ?? entry?.file_url ?? entry?.src ?? '')).trim();
        if (!raw || seen.has(raw)) return;
        seen.add(raw);
        const isImg = /\.(png|jpg|jpeg|gif|webp|heic|heif)$/i.test(raw.split('?')[0] || '');
        items.push({ url: raw, type: isImg ? 'image' : 'document', name: raw.split('/').pop() || 'file' });
      });

    (gigMedia || []).forEach((m: GigMediaItem) => {
      const url = (m.file_url || m.url || '').trim();
      if (!url || seen.has(url)) return;
      seen.add(url);
      const isImg = /^image\//i.test(m.mime_type ?? '') || /\.(png|jpg|jpeg|gif|webp|heic|heif)$/i.test(url.split('?')[0] || '');
      items.push({ url, type: isImg ? 'image' : 'document', name: m.file_name ?? url.split('/').pop() ?? 'file' });
    });

    return items;
  })();

  const imageMedia = allMediaUrls.filter((m) => m.type === 'image');
  const documentMedia = allMediaUrls.filter((m) => m.type === 'document');

  // ---------- Render ----------
  if (retired) return <ErrorState message="Your session changed. Reopen this task to continue." onRetry={() => window.location.reload()} />;
  if (loading || !sessionActive || gig === undefined) {
    return (
      <div className="flex items-center justify-center py-20">
        <div className="text-center">
          <div className="animate-spin rounded-full h-12 w-12 border-b-2 border-primary-600 mx-auto" />
          <p className="mt-4 text-app-text-secondary">Loading the task…</p>
        </div>
      </div>
    );
  }

  // Without the viewer the page could offer a poster their own bid form.
  if (detailFailed || !user) {
    return (
      <>
        <ErrorState message="Couldn't load this task. Check your connection and try again." onRetry={() => void init()} />
        <GigStopRecoveryEntry key={gigId} gigId={gigId} />
      </>
    );
  }

  if (!gig) {
    return (
      <div className="flex items-center justify-center py-20">
        <div className="text-center">
          <h2 className="text-2xl font-bold text-app-text mb-2">Task not found</h2>
          <p className="text-app-text-secondary mb-4">It may have been taken down.</p>
          <GigStopRecoveryEntry key={gigId} gigId={gigId} />
          <button onClick={() => router.push('/app')} className="bg-primary-600 text-white px-6 py-2 rounded-lg hover:bg-primary-700">
            Back to Home
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="bg-app-surface-raised">
      <main className="max-w-5xl mx-auto px-4 sm:px-6 lg:px-8 py-6">
        <GigStopRecoveryEntry key={gigId} gigId={gigId} />
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-8">
          {/* Left */}
          <div className="lg:col-span-2 space-y-6">
            {/* ─── Status Timeline ─── */}
            <ErrorBoundary>
              <GigTimeline
                gig={gig}
                isMyGig={isMyGig}
                asBusiness={asBusiness}
                iAmWorker={iAmWorker}
                hasOffers={hasOffers}
                myReviewAt={myReviewAt}
                onAction={(action) => {
                  switch (action) {
                    case 'start_work': completionRef.current?.startWork(); break;
                    case 'mark_complete': completionRef.current?.markCompleted(); break;
                    case 'confirm_complete': completionRef.current?.confirmCompletion(); break;
                    case 'cancel': completionRef.current?.openCancelModal(); break;
                    case 'message': handleOpenGigChat(); break;
                    case 'compare_bids': if (scope) router.push(bidsPath(gigId)); break;
                    case 'leave_review': router.push(`/app/gigs/${gigId}/review`); break;
                  }
                }}
              />
            </ErrorBoundary>
            {holdNote && <HoldNote note={holdNote} className="lg:hidden" />}

            <div>
              <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-1 sm:flex-nowrap">
                <h1 className="w-full text-3xl font-bold text-app-text mb-2 sm:w-auto">{gig.title}</h1>
                <ShareButton kind="task" id={String(gig.id)} title={gig.title} url={buildGigShareUrl(String(gig.id))} className="mb-2" />
                <GigHeader
                  gigId={gigId}
                  isOwner={isMyGig}
                  currentUserId={currentUserId}
                  initialSaved={Boolean(gig?.viewer_has_saved)}
                />
              </div>
              {launchFeatures.openGigs && (isPoster || iAmWorker) ? <InsightsLink path={isPoster ? `task/${gigId}` : 'tasks?view=did'} /> : null}
              <div className="flex items-center gap-2 text-sm text-app-text-secondary">
                <span>Posted {gigCreatedAt ? timeAgo(gigCreatedAt) : 'recently'}</span>
                <span>•</span>
                <span className="font-medium text-primary-600">{gig.category || 'General'}</span>
              </div>
              {scoped && !isMyGig && currentUserId && gigStatus === 'open' ? <ToYourBid /> : null}
            </div>

            {/* Booked by Pantopus itself: at the top at every size, so that whoever opens the notice about it reads it. */}
            {(isMyGig || iAmWorker) && gig.automatic_booking && gigStatus !== 'cancelled' ? <AutomaticBooking gigId={gigId} booking={gig.automatic_booking} isPoster={isMyGig} actorId={currentUserId} onChanged={handleRefresh} /> : null}
            {isMyGig && gig.nobody_took ? <NobodyTook gigId={gigId} view={gig.nobody_took} /> : null}
            {(isMyGig || iAmWorker) && gig.new_time?.state === 'asked' && <NewTime gigId={gigId} view={gig.new_time} onChanged={handleRefresh} />}
            {iAmWorker && <PayoutSetupCard setup={gig.payout_setup} gigId={gigId} onReady={handleRefresh} />}

            <div className="bg-app-surface rounded-xl p-6 border border-app-border">
              <div className="flex items-center justify-between">
                <div>
                  <p className="text-sm text-app-text-secondary mb-1">
                    {openToOffers ? 'Open to offers' : newPriceHere ? 'Price' : 'Budget'}
                  </p>
                  {openToOffers && aiBudgetRange ? (
                    <>
                      <p className="text-3xl font-bold text-green-600">
                        ${aiBudgetRange.min}<span className="text-xl"> – ${aiBudgetRange.max}</span>
                      </p>
                      <p className="mt-1 text-xs text-app-text-secondary">Suggested range · helpers may bid</p>
                    </>
                  ) : openToOffers ? null : (
                    <p className="text-3xl font-bold text-green-600">
                      ${budget}
                      {budgetMax && budgetMax !== budget && <span className="text-xl"> - ${budgetMax}</span>}
                    </p>
                  )}
                </div>
                <div className="text-right">
                  <p className="text-sm text-app-text-secondary mb-1">Type</p>
                  <p className="text-lg font-semibold text-app-text capitalize">{gig.gig_type?.replace('_', ' ') || 'One Time'}</p>
                </div>
              </div>
              {/* Payment status badge */}
              {paymentStatusFromGig !== 'none' && (
                <div className="mt-3 pt-3 border-t border-app-border-subtle flex items-center gap-2">
                  <span className="text-xs text-app-text-secondary">Payment:</span>
                  <PaymentStatusBadge status={refundReturned ? 'refund_came_back' : paymentStatusFromGig} />
                </div>
              )}
            </div>

            <div className="bg-app-surface rounded-xl p-6 border border-app-border">
              <h2 className="text-xl font-semibold text-app-text mb-4">Description</h2>
              <p className="text-app-text-strong whitespace-pre-wrap leading-relaxed">{gig.description}</p>
              {scope ? <JobRows rows={gig.requirements} className="mt-5 border-t border-app-border-subtle pt-5" /> : null}
            </div>

            <TaskAnswers answers={gig.answers} note={gig.answers_note} showLocks={isPoster} />

            {/* ─── Media Gallery ─── */}
            {allMediaUrls.length > 0 && (
              <div className="bg-app-surface rounded-xl p-6 border border-app-border">
                <h2 className="text-xl font-semibold text-app-text mb-4">
                  Media <span className="text-sm font-normal text-app-text-secondary">({allMediaUrls.length})</span>
                </h2>

                {imageMedia.length > 0 && (
                  <div className="grid grid-cols-3 gap-3 mb-4">
                    {imageMedia.map((m, i) => (
                      <button
                        key={m.url}
                        type="button"
                        onClick={() => setLightboxIndex(i)}
                        className="relative aspect-square rounded-lg overflow-hidden border border-app-border hover:border-primary-400 hover:shadow-md transition group focus:outline-none focus:ring-2 focus:ring-primary-500"
                      >
                        <Image
                          src={m.url}
                          alt={m.name}
                          fill
                          sizes="(max-width: 768px) 33vw, 200px"
                          className="object-cover group-hover:scale-105 transition-transform duration-200"
                          onError={(e) => { (e.target as HTMLImageElement).style.display = 'none'; }}
                          quality={80}
                        />
                        <div className="absolute inset-0 bg-black/0 group-hover:bg-black/10 transition" />
                      </button>
                    ))}
                  </div>
                )}

                {documentMedia.length > 0 && (
                  <div className="space-y-2">
                    {documentMedia.map((m) => (
                      <a
                        key={m.url}
                        href={m.url}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="flex items-center gap-3 p-3 rounded-lg border border-app-border hover:bg-app-hover transition"
                      >
                        <span className="text-2xl"><FileText className="w-6 h-6 inline-block" /></span>
                        <div className="min-w-0 flex-1">
                          <p className="text-sm font-medium text-app-text truncate">{m.name}</p>
                          <p className="text-xs text-app-text-secondary">Click to open</p>
                        </div>
                        <span className="text-app-text-muted text-sm">↗</span>
                      </a>
                    ))}
                  </div>
                )}
              </div>
            )}

            {mediaLoading && allMediaUrls.length === 0 && (
              <div className="bg-app-surface rounded-xl p-6 border border-app-border">
                <div className="flex items-center gap-3">
                  <div className="animate-spin rounded-full h-5 w-5 border-2 border-app-border border-t-gray-600" />
                  <span className="text-sm text-app-text-secondary">Loading media...</span>
                </div>
              </div>
            )}

            <div className="bg-app-surface rounded-xl p-6 border border-app-border">
              <h2 className="text-xl font-semibold text-app-text mb-4">Details</h2>
              <div className="space-y-3">
                {(() => {
                  // Format location nicely. Owners always see the full address;
                  // others see it only after they're accepted (gig.locationUnlocked is set
                  // by the backend's resolveGigPrecision when assignment happens).
                  // Booked by Pantopus itself, the helper reads the address a little later.
                  const comesAt = !isMyGig && gig.automatic_booking?.address_from;
                  const canSeeExactAddress = isPoster || (iAmWorker && !comesAt && gig.locationUnlocked !== false) || Boolean(gig.locationUnlocked);
                  const exactParts = [
                    gig.exact_address,
                    gig.exact_city,
                    [gig.exact_state, gig.exact_zip].filter(Boolean).join(' '),
                  ].filter(Boolean);
                  const exactLabel = exactParts.join(', ');

                  // Owner / assigned helper: full address with a small "shared with helper" hint
                  // so the owner remembers the helper will see this once accepted.
                  if (canSeeExactAddress && exactLabel) {
                    return (
                      <div className="py-2 border-b border-app-border-subtle last:border-0">
                        <div className="flex justify-between items-start gap-3">
                          <span className="text-sm text-app-text-secondary">Address</span>
                          <span className="text-sm font-medium text-app-text text-right">{exactLabel}</span>
                        </div>
                        {isMyGig && (
                          <p className="mt-1 text-xs text-app-text-secondary">
                            🔒 Only visible to you and the helper you accept.
                          </p>
                        )}
                      </div>
                    );
                  }

                  // Public viewer: show only the area + a lock indicator so it's obvious
                  // the precise address is intentionally hidden, not missing.
                  const originMode = (gig.origin_mode || gig.location_type || '').toString();
                  const area = gig.exact_city || gig.approx_city;
                  const areaLabel = area
                    ? `${area}${gig.exact_state ? `, ${gig.exact_state}` : ''}`
                    : 'your area';
                  const originLabel =
                    originMode === 'home' ? `Near ${areaLabel}` :
                    originMode === 'current' ? `Near ${areaLabel}` :
                    originMode === 'address' ? `Near ${areaLabel}` :
                    originMode === 'map_pin' ? `Near ${areaLabel}` :
                    'In Person';
                  return (
                    <div className="py-2 border-b border-app-border-subtle last:border-0">
                      <div className="flex justify-between items-start gap-3">
                        <span className="text-sm text-app-text-secondary">Location</span>
                        <span className="text-sm font-medium text-app-text text-right">{originLabel}</span>
                      </div>
                      <p className="mt-1 text-xs text-app-text-secondary">
                        {comesAt ? addressComes(comesAt, gig.time_zone as string) : iAmWorker && gig.answers_note ? gig.answers_note : '🔒 Exact address hidden — revealed to the helper once the poster accepts.'}
                      </p>
                    </div>
                  );
                })()}

                {/* Mini map — shows exact pin for owner/assigned, ~500m approximation circle for others.
                    Interactive: scroll to zoom, drag to pan, +/− buttons in the corner. */}
                {(() => {
                  const lat = Number(gig.latitude ?? gig.location?.latitude);
                  const lng = Number(gig.longitude ?? gig.location?.longitude);
                  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;
                  const canSeeExactAddress = isPoster || (iAmWorker && !gig.automatic_booking?.address_from && gig.locationUnlocked !== false) || Boolean(gig.locationUnlocked);
                  return (
                    <div className="py-2">
                      <div className="h-64 w-full rounded-xl overflow-hidden border border-app-border">
                        <MiniMap lat={lat} lng={lng} isApprox={!canSeeExactAddress} />
                      </div>
                      <p className="mt-1 text-xs text-app-text-secondary">
                        {canSeeExactAddress
                          ? 'Drag to pan · scroll to zoom.'
                          : 'Approximate area — the blue circle covers ~500m around the actual location. Drag to pan · scroll to zoom.'}
                      </p>
                    </div>
                  );
                })()}

                {scope && gig.time_window_end && (gig.time_window_start || gig.scheduled_start) ? (
                  <DetailRow label="Scheduled for" value={whenText(new Date(gig.time_window_start || gig.scheduled_start), new Date(gig.time_window_end), gig.time_zone)} />
                ) : gig.scheduled_start && (
                  <DetailRow
                    label="Scheduled for"
                    value={new Date(gig.scheduled_start).toLocaleString('en-US', {
                      weekday: 'short',
                      month: 'long',
                      day: 'numeric',
                      year: 'numeric',
                      hour: 'numeric',
                      minute: '2-digit',
                    })}
                  />
                )}

                {needNow ? (gig.deadline && gigStatus === 'open' ? <DetailRow label="Open until" value={untilText(gig.deadline)} /> : null) : gig.deadline && (
                  <DetailRow
                    label="Deadline"
                    value={new Date(gig.deadline).toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric' })}
                  />
                )}
                {gig.estimated_duration && <DetailRow label="Estimated duration" value={`${gig.estimated_duration} ${Number(gig.estimated_duration) === 1 ? 'hour' : 'hours'}`} />}
                {gig.cancellation_policy && (
                  <div className="py-2 border-b border-app-border-subtle last:border-0">
                    <div className="flex justify-between items-center">
                      <span className="text-sm text-app-text-secondary">Cancel Policy</span>
                      <span className="text-sm font-medium text-app-text capitalize">
                        {
                          (() => {
                            const policy = gig.cancellation_policy;
                            if (policy === 'flexible') return <><CircleDot className="w-3 h-3 inline-block text-green-500" /> Flexible</>;
                            if (policy === 'standard') return <><CircleDot className="w-3 h-3 inline-block text-yellow-500" /> Standard</>;
                            if (policy === 'strict') return <><CircleDot className="w-3 h-3 inline-block text-red-500" /> Strict</>;
                            return policy;
                          })()
                        }
                      </span>
                    </div>
                    <p className="mt-1 text-xs text-app-text-secondary">
                      {
                        ({
                          flexible: 'Free cancellation anytime before work starts.',
                          standard: 'Free within 1 hour of acceptance. 5% fee after.',
                          strict: 'Free within 10 minutes of acceptance. 10% fee after.',
                        } as Record<string, string>)[gig.cancellation_policy] || ''
                      }
                    </p>
                  </div>
                )}
              </div>
            </div>

            {launchFeatures.openGigs && isPoster && currentUserId && gigStatus === 'open' &&
              gig?.id === gigId && gig.user_id === currentUserId && gig.updated_at &&
              (gig.scope_version === undefined || (Number.isSafeInteger(gig.scope_version) && gig.scope_version > 0)) && (
              <ErrorBoundary>
                <TaskInquiry refreshKey={offersRefreshKey} job={{
                  gigId, actorId: currentUserId, scopeVersion: gig.scope_version, updatedAt: gig.updated_at,
                  start: gig.scheduled_start ?? undefined, fixedPrice: setPrice ? gig.price : undefined,
                }} />
                <SeenByBusinesses actorId={currentUserId} gigId={gigId} />
              </ErrorBoundary>
            )}

            {/* ─── Q&A Section ─── */}
            {/* Launch cut #4 (Open Gigs): task Q&A is hidden. */}
            {launchFeatures.openGigs && <ErrorBoundary>
              <QASection gigId={gigId} isMyGig={isMyGig} currentUserId={currentUserId}
                canAsk={['open', 'assigned', 'in_progress'].includes(gig.status)} />
            </ErrorBoundary>}

            {/* ─── Change Orders Section ─── */}
            {(isAssigned || isInProgress) && (isPoster || iAmWorker) && (
              <ErrorBoundary>
                <ChangeOrdersSection
                  gigId={gigId}
                  isMyGig={isPoster}
                  iAmWorker={iAmWorker}
                  currentUserId={currentUserId}
                  paymentId={gig?.payment_id}
                  paymentStatus={gig?.payment_status}
                  newPriceElsewhere={newPriceHere}
                />
              </ErrorBoundary>
            )}
          </div>

          {/* Right */}
          <div className="space-y-6">
            <div className="bg-app-surface rounded-xl p-6 border border-app-border">
              <h3 className="text-sm font-medium text-app-text-secondary mb-4">Posted by</h3>
              <div className="flex items-center gap-3 mb-4">
                {/* The photo opens the profile the name links to; an anonymous poster's opens nothing. */}
                <UserAvatarLink href={!isAnonymousPoster && posterUsername ? `/${posterUsername}` : null}>
                  {posterAvatar ? (
                    // Native img: avatars may come from any storage host without Next image remotePatterns churn.
                    <img
                      src={posterAvatar}
                      alt={posterDisplayName}
                      width={48}
                      height={48}
                      className="h-12 w-12 shrink-0 rounded-full object-cover ring-1 ring-app-border-subtle"
                      referrerPolicy="no-referrer"
                    />
                  ) : (
                    <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-full bg-gradient-to-br from-blue-400 to-purple-500 text-lg font-semibold text-white">
                      {posterInitial}
                    </div>
                  )}
                </UserAvatarLink>
                <div>
                  {isAnonymousPoster ? (
                    <p className="font-semibold text-app-text">{posterDisplayName}</p>
                  ) : (
                    <UserIdentityLink
                      userId={posterUserId}
                      username={posterUsername}
                      displayName={posterDisplayName}
                      avatarUrl={posterAvatar}
                      city={poster?.locality?.city}
                      state={poster?.locality?.state}
                      textClassName="font-semibold text-app-text hover:underline"
                    />
                  )}
                </div>
              </div>
              {/* On their own task the poster writes to the helper they picked; before that there is nobody to write to. */}
              {(!isMyGig || gig.accepted_by) && (
                <button
                  onClick={handleOpenGigChat}
                  className="w-full bg-app-surface-sunken text-app-text-strong py-2 rounded-lg hover:bg-app-hover font-medium"
                >
                  Send Message
                </button>
              )}
            </div>

            {/* Completion/cancellation/worker/owner panels */}
            <ErrorBoundary>
              <CompletionFlow
                ref={completionRef}
                gigId={gigId}
                gig={gig as any}
                isOwner={isMyGig}
                asBusiness={asBusiness}
                isWorker={iAmWorker}
                currentUserId={currentUserId}
                gigStatus={gigStatus}
                paymentLifecycleStatus={paymentStatusFromGig}
                onStatusChange={handleRefresh}
                onOpenChat={handleOpenGigChat}
              />
            </ErrorBoundary>

            {/* Payment breakdown (owner and worker) */}
            <ErrorBoundary>
              <PaymentSection
                actorId={currentUserId}
                onChanged={handleRefresh}
                gigId={gigId}
                gigPrice={budget}
                isOwner={isMyGig}
                isWorker={iAmWorker}
                paymentStatusFromGig={paymentStatusFromGig}
                gigStatus={gigStatus}
                onRefundReturned={setRefundReturned}
                onHoldNote={setHoldNote}
              />
            </ErrorBoundary>

            {/* Offers panel (owner only) */}
            {/* Launch cut #4 (Open Gigs): offers, bids and instant-accept are hidden; the lifecycle above stays. */}
            {newPriceHere && <ErrorBoundary>
              <NewPrice gigId={gigId} price={budget} assigned={gigStatus === 'assigned'} isPoster={isMyGig} isWorker={iAmWorker}
                keepsPrice={Boolean(gig?.private_visit)} currentUserId={currentUserId} onChanged={handleRefresh} refreshKey={offersRefreshKey} />
            </ErrorBoundary>}
            {scope && isMyGig && gig?.price_style !== 'need_now' && <ErrorBoundary>
              <PosterCard onAsked={setAskedBid} gigId={gigId} setPrice={setPrice} category={gig.category} rows={gig.requirements} open={gigStatus === 'open'} />
            </ErrorBoundary>}
            {launchFeatures.openGigs && setPrice && isMyGig && <ErrorBoundary>
              <OfferPicks onWaiting={setHasOffers} actorId={currentUserId} asked={asked} gigId={gigId} gigStatus={gigStatus} refreshKey={offersRefreshKey} compare={scope} />
            </ErrorBoundary>}
            {launchFeatures.openGigs && !setPrice && <ErrorBoundary>
              <OffersPanel
                onWaiting={setHasOffers}
                asked={asked}
                actorId={currentUserId}
                gigId={gigId}
                gigStatus={gigStatus}
                gigPrice={budget}
                isOwner={isMyGig}
                paymentStatus={paymentStatusFromGig}
                onStatusChange={handleRefresh}
                onOpenChat={handleOpenGigChat}
                refreshKey={offersRefreshKey}
                compare={scope}
              />
            </ErrorBoundary>}

            {/* Bid panel (non-owner only). An open instant-accept task is claimed,
                not bid on, as on the apps and gigs-v2: the first helper to accept gets it. */}
            {launchFeatures.openGigs && <ErrorBoundary>
              {gig?.engagement_mode === 'instant_accept' && gigStatus === 'open' && !isMyGig && currentUserId ? (
                <InstantAcceptButton gigId={gigId} price={budget} onAccepted={handleRefresh} />
              ) : scoped && !isMyGig ? (
                <ScopedBid gig={bidGigOf(gig)} currentUserId={currentUserId} onChanged={handleRefresh} onOpenChat={handleOpenGigChat} refreshKey={offersRefreshKey} />
              ) : setPrice ? (!isMyGig && (
                <SetPriceOffer gigId={gigId} gigStatus={gigStatus} price={budget} currentUserId={currentUserId} readKey={gig.read_key}
                  onChanged={handleRefresh} onOpenChat={handleOpenGigChat} refreshKey={offersRefreshKey} />
              )) : (
                <BidPanel
                  gigId={gigId}
                  gigStatus={gigStatus}
                  gigPrice={budget}
                  quotes={gig?.engagement_mode === 'quotes'}
                  isOwner={isMyGig}
                  currentUserId={currentUserId}
                  readKey={gig.read_key}
                  onBidChange={handleRefresh}
                  onOpenChat={handleOpenGigChat}
                />
              )}
            </ErrorBoundary>}

            <div className="bg-yellow-50 rounded-xl p-6 border border-yellow-200">
              <h3 className="text-sm font-semibold text-yellow-900 mb-2"><Lock className="w-4 h-4 inline-block" /> Safety Tips</h3>
              <ul className="text-xs text-yellow-800 space-y-1">
                <li>• Meet in public places</li>
                <li>• Don&apos;t share personal info</li>
                <li>• Use in-app payments</li>
                <li>• Report suspicious activity</li>
              </ul>
            </div>
          </div>
        </div>
      </main>

      {/* ─── Media Lightbox ─── */}
      {lightboxIndex !== null && imageMedia.length > 0 && (
        <MediaLightbox
          images={imageMedia}
          currentIndex={lightboxIndex}
          onClose={() => setLightboxIndex(null)}
          onNavigate={setLightboxIndex}
        />
      )}
    </div>
  );
}
