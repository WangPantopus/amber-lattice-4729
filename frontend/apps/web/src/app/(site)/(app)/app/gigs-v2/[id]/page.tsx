'use client';

import { useGigListSession } from '@/hooks/useGigListSession';
import ErrorState from '@/components/ui/ErrorState';
import { useBusinessGigAccess } from '@/hooks/useBusinessGigAccess';
import { usePaymentRedirectCleanup } from '@/hooks/usePaymentRedirectCleanup';

import { gigBidCheckoutUrl } from '@/components/gig-detail/GigBidCheckout';

import { Suspense, useCallback, useEffect, useRef, useState } from 'react';
import { useParams, useRouter } from 'next/navigation';
import Image from 'next/image';
import dynamic from 'next/dynamic';
// The mini map below renders react-leaflet directly, so it brings Leaflet's stylesheet itself.
import 'leaflet/dist/leaflet.css';
import * as api from '@pantopus/api';
import { askingAdult } from '@/lib/askingAdult';
import { getAuthToken } from '@pantopus/api';
import { toast } from '@/components/ui/toast-store';
import { confirmStore } from '@/components/ui/confirm-store';
import { useBadges } from '@/contexts/BadgeContext';

// Import existing web gig-detail components
import GigHeader from '@/components/gig-detail/GigHeader';
import GigTimeline from '@/components/gig-detail/GigTimeline';
import { gigChatHref } from '@/components/gig-detail/gigChatHref';
import BidPanel from '@/components/gig-detail/BidPanel';
import OffersPanel from '@/components/gig-detail/OffersPanel';
import CompletionFlow, { type CompletionFlowHandle } from '@/components/gig-detail/CompletionFlow';
import GigStopRecoveryEntry from '@/components/gig-detail/GigStopRecoveryEntry';
import PaymentSection, { HoldNote } from '@/components/gig-detail/PaymentSection';
import QASection from '@/components/gig-detail/QASection';
import ChangeOrdersSection from '@/components/gig-detail/ChangeOrdersSection';
import SetPriceOffer from '@/components/gigs/SetPriceOffer';
import OfferPicks from '@/components/gigs/OfferPicks';
import NewPrice from '@/components/gigs/NewPrice';
import DetailRow from '@/components/gig-detail/DetailRow';
import { useGigScope } from '@/lib/takenCareOf';
import JobRows from '@/components/deals/JobRows';
import TaskAnswers from '@/components/gig-detail/TaskAnswers';
import AutomaticBooking from '@/components/deals/hold/AutomaticBooking';
import PosterCard from '@/components/deals/PosterCard';
import ScopedBid from '@/components/deals/ScopedBid';
import { bidGigOf } from '@/components/deals/bid';
import { bidPath, bidsPath } from '@/components/deals/paths';
import ToYourBid from '@/components/deals/ToYourBid';
import { addressComes, lengthText, whenText } from '@/components/deals/times';

// V2 components (extracted from inline)
import OffersPanelV2Comp from '@/components/gig-detail-v2/OffersPanelV2';
import InstantAcceptButtonComp from '@/components/gig-detail-v2/InstantAcceptButton';
import NewTime from '@/components/gig-detail/NewTime';
import { NobodyTook, untilText, useReadAt } from '@/components/gig-detail/NeedNowEnd';
import ETATrackerComp from '@/components/gig-detail-v2/ETATracker';
import ActiveTaskPanel from '@/components/gig-detail-v2/ActiveTaskPanel';
import { launchFeatures } from '@/lib/featureFlags';
import { fetchMe } from '@/lib/me';

// ─── Lazy Leaflet ────────────────────────────────────────────────────

const MiniMap = dynamic(
  () =>
    import('react-leaflet').then(({ MapContainer, TileLayer, Marker }) => {
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      const L = require('leaflet') as typeof import('leaflet');
      const icon = new L.Icon({
        iconUrl: '/leaflet/marker-icon.png',
        iconRetinaUrl: '/leaflet/marker-icon-2x.png',
        shadowUrl: '/leaflet/marker-shadow.png',
        iconSize: [25, 41],
        iconAnchor: [12, 41],
      });
      return function MiniMapInner({ lat, lng }: { lat: number; lng: number }) {
        return (
          <MapContainer
            center={[lat, lng]}
            zoom={14}
            scrollWheelZoom={false}
            dragging={false}
            zoomControl={false}
            attributionControl={false}
            style={{ height: '100%', width: '100%', borderRadius: '0.75rem' }}
          >
            <TileLayer url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png" />
            <Marker position={[lat, lng]} icon={icon} />
          </MapContainer>
        );
      };
    }),
  { ssr: false }
);

// ─── Constants ───────────────────────────────────────────────────────

const WAY_LABELS: Record<string, { icon: string; label: string }> = {
  set_price: { icon: '🏷️', label: 'Set price' },
  need_now: { icon: '⚡', label: 'Need now' },
  quotes: { icon: '💼', label: 'Quotes' },
  open_bids: { icon: '📋', label: 'Offers' },
};


// ─── Trust Capsule ───────────────────────────────────────────────────

function TrustCapsule({
  verified,
  rating,
  reviewCount,
  reliabilityScore,
  gigsCompleted,
  distanceMiles,
  isRecommended,
}: {
  verified: boolean;
  rating: number | null;
  reviewCount: number;
  reliabilityScore: number;
  gigsCompleted: number;
  distanceMiles?: number;
  isRecommended?: boolean;
}) {
  return (
    <div className="relative bg-gray-100 rounded-lg px-3 py-2">
      {isRecommended && (
        <span className="absolute -top-2 right-2 bg-green-700 text-white text-[10px] font-bold px-2 py-0.5 rounded-full">
          Best Match
        </span>
      )}
      <div className="flex flex-wrap items-center gap-3 text-xs text-gray-600">
        {verified && (
          <span className="flex items-center gap-1 text-green-600 font-semibold">
            <svg className="w-3.5 h-3.5" fill="currentColor" viewBox="0 0 20 20">
              <path fillRule="evenodd" d="M10 18a8 8 0 100-16 8 8 0 000 16zm3.707-9.293a1 1 0 00-1.414-1.414L9 10.586 7.707 9.293a1 1 0 00-1.414 1.414l2 2a1 1 0 001.414 0l4-4z" clipRule="evenodd" />
            </svg>
            Verified
          </span>
        )}
        {rating != null && (
          <span className="font-medium">⭐ {rating.toFixed(1)} ({reviewCount})</span>
        )}
        <span className="font-medium">✓ {Math.round(reliabilityScore)}% reliable</span>
        <span className="font-medium">{gigsCompleted} gigs done</span>
        {distanceMiles != null && (
          <span className="font-medium">{distanceMiles.toFixed(1)} mi away</span>
        )}
      </div>
    </div>
  );
}

// ─── Offer Card V2 ──────────────────────────────────────────────────

function OfferCardV2({
  offer,
  onAccept,
  onDecline,
}: {
  offer: any;
  onAccept: (id: string) => void;
  onDecline: (id: string) => void;
}) {
  const user = offer.user || offer.bidder || {};
  const trust = offer.trust_capsule || {};
  const isRecommended = offer.is_recommended || offer.match_rank === 1;
  const displayName = user.first_name
    ? `${user.first_name} ${user.last_name || ''}`.trim()
    : user.name || user.username || 'Helper';

  return (
    <div className={`bg-white rounded-xl border p-4 space-y-3 ${isRecommended ? 'border-l-4 border-l-green-500 border-gray-200' : 'border-gray-200'}`}>
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-3">
          {user.profile_picture_url ? (
            <Image
              src={user.profile_picture_url}
              alt={displayName}
              width={36}
              height={36}
              className="rounded-full object-cover"
              sizes="36px"
              quality={75}
            />
          ) : (
            <div className="w-9 h-9 rounded-full bg-primary-100 flex items-center justify-center text-sm font-bold text-primary-700">
              {(displayName[0] || '?').toUpperCase()}
            </div>
          )}
          <span className="font-semibold text-gray-900 truncate">{displayName}</span>
        </div>
        <span className="text-lg font-bold text-gray-900">
          ${Number(offer.amount || offer.price || 0).toFixed(0)}
        </span>
      </div>

      <TrustCapsule
        verified={trust.verified ?? user.verified ?? false}
        rating={trust.average_rating ?? user.average_rating ?? null}
        reviewCount={trust.review_count ?? user.review_count ?? 0}
        reliabilityScore={trust.reliability_score ?? user.reliability_score ?? 0}
        gigsCompleted={trust.gigs_completed ?? user.gigs_completed ?? 0}
        distanceMiles={trust.distance_miles ?? offer.distance_miles}
        isRecommended={isRecommended}
      />

      {offer.message && (
        <p className="text-sm text-gray-500 line-clamp-2">{offer.message}</p>
      )}

      <div className="flex items-center gap-4">
        <button
          onClick={() => onAccept(offer.id)}
          className="px-5 py-2 bg-green-700 text-white text-sm font-semibold rounded-lg hover:bg-green-800 transition-colors"
        >
          Accept
        </button>
        <button
          onClick={() => onDecline(offer.id)}
          className="text-sm text-gray-500 hover:text-gray-700"
        >
          Decline
        </button>
      </div>
    </div>
  );
}

// ─── Offers Panel V2 ────────────────────────────────────────────────

function OffersPanelV2({
  offers,
  gig,
  onAcceptOffer,
  onDeclineOffer,
  loading,
}: {
  offers: any[];
  gig: any;
  onAcceptOffer: (id: string) => void;
  onDeclineOffer: (id: string) => void;
  loading: boolean;
}) {
  const [expanded, setExpanded] = useState(false);

  if (gig.engagement_mode === 'instant_accept') return null;

  if (loading) {
    return (
      <div className="flex justify-center py-8">
        <div className="animate-spin h-6 w-6 border-2 border-primary-600 border-t-transparent rounded-full" />
      </div>
    );
  }

  if (offers.length === 0) {
    return (
      <div className="text-center py-8">
        <p className="text-gray-500 font-medium">Waiting for offers</p>
        <div className="flex justify-center gap-1.5 mt-2">
          <span className="w-1.5 h-1.5 rounded-full bg-gray-300 animate-pulse" />
          <span className="w-1.5 h-1.5 rounded-full bg-gray-400 animate-pulse delay-75" />
          <span className="w-1.5 h-1.5 rounded-full bg-gray-500 animate-pulse delay-150" />
        </div>
      </div>
    );
  }

  const sorted = [...offers].sort((a, b) => (a.match_rank ?? 999) - (b.match_rank ?? 999));
  const visible = expanded ? sorted : sorted.slice(0, 3);
  const remaining = sorted.length - 3;

  return (
    <div className="space-y-3">
      <h3 className="font-bold text-gray-900">
        {gig.engagement_mode === 'quotes' ? 'Quotes' : 'Offers'} ({sorted.length})
      </h3>
      <div className="space-y-3">
        {visible.map(offer => (
          <OfferCardV2
            key={offer.id}
            offer={offer}
            onAccept={onAcceptOffer}
            onDecline={onDeclineOffer}
          />
        ))}
      </div>
      {remaining > 0 && (
        <button
          onClick={() => setExpanded(!expanded)}
          className="mx-auto block px-4 py-2 text-sm font-semibold text-primary-600 border border-primary-500 rounded-full hover:bg-primary-50 transition-colors"
        >
          {expanded ? 'Show less' : `See more offers (${remaining})`}
        </button>
      )}
    </div>
  );
}

// ─── Instant Accept Button ──────────────────────────────────────────

function InstantAcceptButton({
  gigId,
  onAccepted,
}: {
  gigId: string;
  onAccepted: () => void;
}) {
  const [state, setState] = useState<'idle' | 'loading' | 'success' | 'error'>('idle');
  const [errorMsg, setErrorMsg] = useState('');

  const handlePress = async () => {
    if (state !== 'idle') return;
    setState('loading');
    setErrorMsg('');
    try {
      const resp = await askingAdult(() => api.gigs.instantAccept(gigId));
      setState('success');
      if (resp?.requiresPaymentSetup) {
        toast.success("You're assigned! Waiting for the task owner to finish payment authorization.");
      } else {
        toast.success("You're assigned!");
      }
      setTimeout(onAccepted, 800);
    } catch (err: any) {
      const status = err?.status || err?.response?.status;
      if (status === 409) {
        setErrorMsg('This task was just taken by someone else');
        toast.warning('This task was just taken by someone else');
      } else {
        setErrorMsg(err?.message || 'Something went wrong');
      }
      setState('error');
    }
  };

  if (state === 'success') {
    return (
      <div className="bg-green-700 text-white text-center py-4 rounded-xl font-bold text-lg animate-pulse">
        ✓ You're assigned!
      </div>
    );
  }

  return (
    <div>
      <button
        onClick={handlePress}
        disabled={state === 'loading'}
        className="w-full bg-green-700 text-white py-4 rounded-xl font-bold text-lg hover:bg-green-800 disabled:opacity-60 transition-colors"
      >
        {state === 'loading' ? (
          <span className="flex items-center justify-center gap-2">
            <span className="animate-spin h-5 w-5 border-2 border-white border-t-transparent rounded-full" />
            Accepting…
          </span>
        ) : (
          'I Can Help! 🤝'
        )}
      </button>
      {errorMsg && <p className="text-red-600 text-sm text-center mt-2">{errorMsg}</p>}
    </div>
  );
}

// ─── ETA Tracker ────────────────────────────────────────────────────

function ETATracker({ gig, socket }: { gig: any; socket: any }) {
  const [eta, setEta] = useState<number | null>(gig.helper_eta_minutes ?? null);
  const [lastUpdated, setLastUpdated] = useState<string | null>(gig.helper_location_updated_at ?? null);
  const [sharing, setSharing] = useState(false);

  useEffect(() => {
    if (!socket || !gig.id) return;
    const onEtaUpdate = (data: any) => {
      if (data.eta_minutes != null) setEta(data.eta_minutes);
      setLastUpdated(new Date().toISOString());
    };
    socket.on('gig:eta-update', onEtaUpdate);
    return () => { socket.off('gig:eta-update', onEtaUpdate); };
  }, [socket, gig.id]);

  const handleShare = async () => {
    if (sharing) return;
    setSharing(true);
    try {
      const result = await api.gigs.shareGigStatus(gig.id);
      await navigator.clipboard.writeText(result.share_url);
      toast.success('Link copied!');
    } catch {
      toast.error('Failed to generate share link');
    } finally {
      setSharing(false);
    }
  };

  const staleMins = lastUpdated
    ? Math.floor((Date.now() - new Date(lastUpdated).getTime()) / 60000)
    : null;
  const isStale = staleMins != null && staleMins > 5;

  if (gig.status !== 'assigned' && gig.status !== 'in_progress') return null;

  return (
    <div className="bg-primary-50 border border-primary-200 rounded-xl p-4 space-y-3">
      <div className="flex items-center gap-3">
        <div className="w-10 h-10 bg-white rounded-full flex items-center justify-center">
          <svg className="w-5 h-5 text-primary-600" fill="none" stroke="currentColor" viewBox="0 0 24 24">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M17.657 16.657L13.414 20.9a1.998 1.998 0 01-2.827 0l-4.244-4.243a8 8 0 1111.314 0z" />
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 11a3 3 0 11-6 0 3 3 0 016 0z" />
          </svg>
        </div>
        <div>
          <p className="font-semibold text-gray-900">
            {eta != null
              ? `Helper is on the way — ETA: ~${eta} min`
              : 'Helper accepted — waiting for location update'}
          </p>
          {isStale && (
            <p className="text-xs text-gray-400 mt-0.5">Last updated {staleMins} min ago</p>
          )}
        </div>
      </div>
      <button
        onClick={handleShare}
        disabled={sharing}
        className="inline-flex items-center gap-1.5 px-4 py-2 text-sm font-semibold text-primary-600 border border-primary-300 bg-white rounded-full hover:bg-primary-50 disabled:opacity-50"
      >
        <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M8.684 13.342C8.886 12.938 9 12.482 9 12c0-.482-.114-.938-.316-1.342m0 2.684a3 3 0 110-2.684m0 2.684l6.632 3.316m-6.632-6l6.632-3.316m0 0a3 3 0 105.367-2.684 3 3 0 00-5.367 2.684zm0 9.316a3 3 0 105.368 2.684 3 3 0 00-5.368-2.684z" />
        </svg>
        {sharing ? 'Sharing…' : 'Share Status'}
      </button>
    </div>
  );
}

// ─── Main Page Content ──────────────────────────────────────────────

function GigDetailV2Content() {
  const router = useRouter();
  const { id: gigId } = useParams<{ id: string }>();
  const { socket } = useBadges();

  const completionFlowRef = useRef<CompletionFlowHandle>(null);
  const session = useGigListSession();
  const { isCurrent: isSessionCurrent } = session;
  const reads = useRef({ user: 0, gig: 0, offers: 0, media: 0, payment: 0 });
  const beginRead = useCallback((kind: keyof typeof reads.current) => {
    const version = ++reads.current[kind];
    return () => isSessionCurrent() && reads.current[kind] === version;
  }, [isSessionCurrent]);

  // State
  const [currentUser, setCurrentUser] = useState<any>(null);
  // A socket refresh can supersede the initial read before it settles.
  const [gig, setGig] = useState<any>();
  const [detailFailed, setDetailFailed] = useState(false);
  const [offersV2, setOffersV2] = useState<any[]>([]);
  // Counts reads of the task, so the price panels read their own part again with it.
  const [gigReads, setGigReads] = useState(0);
  const [offersLoading, setOffersLoading] = useState(false);
  const [holdNote, setHoldNote] = useState<string | null>(null);
  const [offersUnavailable, setOffersUnavailable] = useState(false);
  const [loading, setLoading] = useState(true);
  const [gigPayment, setGigPayment] = useState<any>(null);
  const [gigMedia, setGigMedia] = useState<any[]>([]);

  // Derived
  const currentUserId = currentUser?.id;
  // GET /api/gigs/:id names a business poster as a business identity (`creator.type`), with no account_type.
  const canManageGigAsBusinessMember = useBusinessGigAccess(
    currentUserId, gig?.user_id || gig?.poster_user_id || gig?.poster_id,
    gig?.creator?.type === 'business', gig,
  );
  const isPoster = Boolean(
    currentUserId &&
    (gig?.user_id === currentUserId || gig?.poster_id === currentUserId || gig?.poster_user_id === currentUserId)
  );
  // A business's owner and staff manage its task as the business. Reviews, tips, change requests and live status
  // sharing stay with the poster's own account and the worker, as on the server.
  const asBusiness = !isPoster && canManageGigAsBusinessMember;
  const isMyGig = isPoster || asBusiness;
  const acceptedBy = gig?.accepted_by || gig?.acceptedBy?.id || gig?.accepted_bid?.bidder_id || gig?.worker_id;
  const iAmWorker = Boolean(currentUserId && String(acceptedBy) === String(currentUserId));
  const gigStatus = gig?.status || '';
  const engagementMode = gig?.engagement_mode || 'curated_offers';
  const setPrice = gig?.price_style === 'set_price';
  const newPriceHere = setPrice || gig?.price_style === 'need_now';
  // What the job includes, a bid's answers and Compare bids (`gig_scope`). A task from before has no list and works as it did.
  const scope = useGigScope().on;
  /** Whom Pantopus asks this poster's bank for by itself, right now. */
  const [askedBid, setAskedBid] = useState<api.deals.ComparedBid | null | undefined>(undefined);
  const asked = scope && isMyGig && gigStatus === 'open' && gig?.price_style !== 'need_now' ? askedBid : null;
  const scoped = scope && Array.isArray(gig?.requirements) && gig?.price_style !== 'need_now';
  const paymentStatus = (() => {
    const v = gigPayment?.payment_status ?? gigPayment?.status ?? gig?.payment_status;
    return typeof v === 'string' ? v : null;
  })();

  // ── Data loading ──

  const loadCurrentUser = useCallback(async () => {
    const current = beginRead('user');
    if (!current()) return;
    try {
      const res = await fetchMe();
      if (current()) setCurrentUser(res);
    } catch { /* not critical */ }
  }, [beginRead]);

  const loadGig = useCallback(async () => {
    const current = beginRead('gig');
    if (!gigId || !current()) return;
    try {
      const result = await api.gigs.getGigById(gigId);
      if (!current()) return;
      if (result?.id !== gigId) throw new Error('Unexpected task response');
      setGig(result);
      setDetailFailed(false);
      setGigReads((reads) => reads + 1);
    } catch (err) {
      if (!current()) return;
      // A block or replacement may have removed the previous helper's note.
      setGig(null);
      setDetailFailed((err as { statusCode?: number })?.statusCode !== 404);
    }
  }, [gigId, beginRead]);

  const loadOffers = useCallback(async () => {
    const current = beginRead('offers');
    if (!gigId || !currentUserId || !current()) return;
    // Only owner sees offers
    if (!isMyGig) return;
    setOffersLoading(true);
    setOffersUnavailable(false);
    setOffersV2([]);
    try {
      const res = await api.gigs.getGigOffersV2(gigId);
      if (!Array.isArray(res?.offers)) throw new Error('Missing offers');
      if (current()) setOffersV2(res.offers);
    } catch {
      // Manual bids can remain available without a ranking. If neither
      // read succeeds, never offer a previous recommendation for hire.
      if (!current()) return;
      try {
        const bidsRes = await api.gigs.getGigBids(gigId);
        if (!Array.isArray(bidsRes?.bids)) throw new Error('Missing bids');
        if (current()) setOffersV2(bidsRes.bids);
      } catch {
        if (current()) setOffersUnavailable(true);
      }
    } finally {
      if (current()) setOffersLoading(false);
    }
  }, [gigId, currentUserId, isMyGig, beginRead]);

  const loadMedia = useCallback(async () => {
    const current = beginRead('media');
    if (!gigId || !current()) return;
    try {
      const res = await api.upload.getGigMedia(gigId);
      if (current()) setGigMedia((res as any)?.media || []);
    } catch { if (current()) setGigMedia([]); }
  }, [gigId, beginRead]);

  const loadPayment = useCallback(async () => {
    const current = beginRead('payment');
    if (!gigId || !current()) return;
    try {
      const res = await api.payments.getPaymentForGig(gigId);
      if (current()) setGigPayment((res as any)?.payment || null);
    } catch { if (current()) setGigPayment(null); }
  }, [gigId, beginRead]);

  // Init
  useEffect(() => {
    const token = getAuthToken();
    if (!token) { router.push('/login'); return; }
    if (!isSessionCurrent()) return;
    let active = true;
    setLoading(true);
    Promise.all([loadCurrentUser(), loadGig(), loadMedia(), loadPayment()])
      .finally(() => { if (active && isSessionCurrent()) setLoading(false); });
    return () => { active = false; };
  }, [loadCurrentUser, loadGig, loadMedia, loadPayment, router, isSessionCurrent]);

  // Load offers after we know the user
  useEffect(() => {
    if (currentUserId && gig) loadOffers();
  }, [currentUserId, gig, loadOffers]);

  // Socket
  useEffect(() => {
    if (!gigId || !socket || !session.active) return;
    // A reconnect creates a new room membership. Reread changes missed
    // between the initial request and joining, or during a disconnect.
    const join = () => {
      if (!isSessionCurrent()) return;
      socket.emit('gig:join', { gigId });
      void loadGig();
    };
    socket.on('connect', join);
    if (socket.connected) join();
    return () => {
      socket.off('connect', join);
      if (socket.connected) socket.emit('gig:leave', { gigId });
    };
  }, [gigId, socket, session.active, isSessionCurrent, loadGig]);

  useEffect(() => {
    if (!gigId || !socket || !isSessionCurrent()) return;
    const refresh = () => { loadGig(); loadPayment(); loadOffers(); };
    const onWorkerAck = (event: { gigId?: string }) => {
      if (event?.gigId === gigId) void loadGig();
    };
    socket.on('gig:worker-ack', onWorkerAck);
    socket.on('gig:status-change', refresh);
    const bidsChanged = () => { loadGig(); loadOffers(); };
    const paymentChanged = () => { loadPayment(); };
    const qaChanged = () => { loadGig(); };
    socket.on('gig:bid-update', bidsChanged);
    socket.on('gig:bid-accepted', refresh);
    socket.on('gig:payment-update', paymentChanged);
    socket.on('gig:completion-update', refresh);
    socket.on('gig:qa-update', qaChanged);

    return () => {
      socket.off('gig:worker-ack', onWorkerAck);
      socket.off('gig:status-change', refresh);
      socket.off('gig:bid-update', bidsChanged);
      socket.off('gig:bid-accepted', refresh);
      socket.off('gig:payment-update', paymentChanged);
      socket.off('gig:completion-update', refresh);
      socket.off('gig:qa-update', qaChanged);
    };
  }, [gigId, socket, loadGig, loadPayment, loadOffers, isSessionCurrent, session.active]);

  // Handlers
  useReadAt(gig?.price_style === 'need_now' && gig.status === 'open' ? gig.deadline : null, loadGig);
  const handleStatusChange = () => { loadGig(); loadPayment(); loadOffers(); };
  const handleOpenChat = async () => {
    if (!gigId || !isSessionCurrent()) return;
    try {
      const res = await api.gigs.getGigChatRoom(gigId);
      if (!isSessionCurrent()) return;
      const href = gigChatHref(res);
      if (href) router.push(href);
      else toast.info('Chat thread not available yet for this task.');
    } catch (err: unknown) {
      if (isSessionCurrent()) toast.error(err instanceof Error ? err.message : "Couldn't open the chat.");
    }
  };
  const handleAcceptOffer = (offerId: string) => {
    if (gigId && isSessionCurrent()) router.push(scope ? bidPath(gigId, offerId) : gigBidCheckoutUrl(gigId, offerId));
  };
  const handleDeclineOffer = async (offerId: string) => {
    if (!gigId || !isSessionCurrent()) return;
    const yes = await confirmStore.open({
      title: 'Decline this offer?',
      description: 'The helper is notified that you declined their offer.',
      confirmLabel: 'Decline',
      variant: 'destructive',
    });
    if (!yes || !isSessionCurrent()) return;
    try {
      await api.gigs.rejectBid(gigId, offerId);
      if (!isSessionCurrent()) return;
      toast.success('Offer declined.');
      loadGig();
      loadOffers();
    } catch (err: unknown) {
      if (isSessionCurrent()) toast.error(err instanceof Error ? err.message : "Couldn't decline the offer.");
    }
  };

  // Loading
  if (session.retired) return <ErrorState message="Your session changed. Reopen this task to continue." onRetry={() => window.location.reload()} />;
  if (loading || !session.active || gig === undefined) {
    return (
      <div className="flex items-center justify-center min-h-[50vh]">
        <div className="animate-spin h-8 w-8 border-2 border-primary-600 border-t-transparent rounded-full" />
      </div>
    );
  }

  if (detailFailed) {
    return (
      <>
        <ErrorState message="Couldn't load this task. Check your connection and try again." onRetry={() => void loadGig()} />
        <GigStopRecoveryEntry key={gigId} gigId={gigId} />
      </>
    );
  }

  if (!gig) {
    return (
      <div className="flex flex-col items-center justify-center min-h-[50vh]">
        <p className="text-gray-500 text-lg">Task not found</p>
        <GigStopRecoveryEntry key={gigId} gigId={gigId} />
      </div>
    );
  }

  const engInfo = WAY_LABELS[gig?.price_style || ''] || WAY_LABELS.open_bids;

  return (
    <div className="max-w-6xl mx-auto px-4 py-6">
      <GigStopRecoveryEntry key={gigId} gigId={gigId} />
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-8">
        {/* ── Left column (2/3) ── */}
        <div className="lg:col-span-2 space-y-6">
          <GigHeader
            gigId={gigId!}
            isOwner={isMyGig}
            currentUserId={currentUserId}
            initialSaved={Boolean(gig?.viewer_has_saved)}
          />
          {holdNote && <HoldNote note={holdNote} className="lg:hidden" />}

          {/* Booked by Pantopus itself: at the top at every size, so that whoever opens the notice about it reads it. */}
          {(isMyGig || iAmWorker) && gig.automatic_booking && gigStatus !== 'cancelled' ? <AutomaticBooking gigId={gigId!} booking={gig.automatic_booking} isPoster={isMyGig} actorId={currentUserId} onChanged={handleStatusChange} /> : null}
          {isMyGig && gig.nobody_took ? <NobodyTook gigId={gigId!} view={gig.nobody_took} /> : null}
          {(isMyGig || iAmWorker) && gig.new_time?.state === 'asked' && <NewTime gigId={gigId!} view={gig.new_time} onChanged={handleStatusChange} />}

          {/* ── Gig info card ── */}
          <div className="bg-white border border-gray-200 rounded-2xl p-6 space-y-4">
            <h1 className="text-2xl font-bold text-gray-900">{gig.title || 'Untitled Task'}</h1>
            {scoped && !isMyGig && currentUserId && gigStatus === 'open' ? <ToYourBid /> : null}
            {gig.description && (
              <p className="text-gray-600 leading-relaxed whitespace-pre-line">{gig.description}</p>
            )}
            {scope ? <JobRows rows={gig.requirements} /> : null}
            <TaskAnswers answers={gig.answers} note={gig.answers_note} showLocks={isMyGig} />
            <div className="flex flex-wrap gap-2">
              {gig.category && (
                <span className="px-3 py-1 rounded-full text-sm font-medium border border-primary-500 text-primary-600">
                  {gig.category}
                </span>
              )}
              {gig.schedule_type && (
                <span className="px-3 py-1 rounded-full text-sm font-medium bg-gray-100 text-gray-700 capitalize">
                  {gig.schedule_type === 'asap'
                    ? '⚡ Now'
                    : gig.schedule_type === 'scheduled' && gig.time_window_start
                    ? `🗓️ ${new Date(gig.time_window_start).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit' })}`
                    : gig.schedule_type === 'today'
                    ? '📅 Today'
                    : gig.schedule_type === 'flexible'
                    ? '🤷 Flexible'
                    : gig.schedule_type.replace(/_/g, ' ')}
                </span>
              )}
              <span className="px-3 py-1 rounded-full text-sm font-medium bg-gray-100 text-gray-700">
                {gig.pay_type === 'offers'
                  ? 'Open to offers'
                  : gig.pay_type === 'hourly'
                  ? `$${Number(gig.price || 0)}/hr`
                  : `$${Number(gig.price || 0)}`}
              </span>
            </div>
            {scope && gig.time_window_start && (gig.time_window_end || gig.estimated_duration) ? (
              <p className="text-sm text-app-text-secondary">{[whenText(new Date(gig.time_window_start), gig.time_window_end ? new Date(gig.time_window_end) : null, gig.time_zone), lengthText(Number(gig.estimated_duration))].filter(Boolean).join(' · ')}</p>
            ) : null}
            {gig.price_style === 'need_now' && gigStatus === 'open' && gig.deadline ? <p className="text-sm text-app-text-secondary">Open until {untilText(gig.deadline)}</p> : null}
            {(gig.exact_city || gig.exact_state || gig.approx_address) && (
              <p className="text-sm text-gray-500">
                📍 {[gig.exact_city, gig.exact_state].filter(Boolean).join(', ') || gig.approx_address}
              </p>
            )}
            {!isMyGig && gig.automatic_booking?.address_from ? <p className="text-sm text-app-text-secondary">{addressComes(gig.automatic_booking.address_from, gig.time_zone)}</p> : null}
            {gig.locationUnlocked && (
              <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-medium bg-green-50 text-green-700">
                <svg className="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M8 11V7a4 4 0 118 0m-4 8v2m-6 4h12a2 2 0 002-2v-6a2 2 0 00-2-2H6a2 2 0 00-2 2v6a2 2 0 002 2z" />
                </svg>
                Address unlocked
              </span>
            )}
            {(() => {
              const lat = Number(gig.latitude ?? gig.location?.latitude);
              const lng = Number(gig.longitude ?? gig.location?.longitude);
              if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;
              return (
                <div className="h-48 w-full rounded-xl overflow-hidden border border-gray-200">
                  <MiniMap lat={lat} lng={lng} />
                </div>
              );
            })()}
          </div>

          {/* Engagement mode badge. Launch cut #4 (Open Gigs): the bidding format isn't shown. */}
          <div className="flex items-center gap-2">
            {launchFeatures.openGigs && <span className="inline-flex items-center gap-1 px-3 py-1 rounded-full text-sm font-medium bg-primary-50 text-primary-700 border border-primary-200">
              {engInfo.icon} {engInfo.label}
            </span>}
            {gigStatus && (
              <span className="inline-flex px-3 py-1 rounded-full text-sm font-medium bg-gray-100 text-gray-700 capitalize">
                {gigStatus.replace(/_/g, ' ')}
              </span>
            )}
          </div>

          <GigTimeline
            gig={gig}
            isMyGig={isMyGig}
            asBusiness={asBusiness}
            iAmWorker={iAmWorker}
            onAction={(action) => { if (scope && action === 'compare_bids') router.push(bidsPath(gigId!)); else handleStatusChange(); }}
          />

          {/* Instant accept for non-owner helpers */}
          {/* Launch cut #4 (Open Gigs): stranger instant-accept, Q&A, offers and bids are hidden. */}
          {launchFeatures.openGigs && engagementMode === 'instant_accept' && gigStatus === 'open' && !isMyGig && (
            <InstantAcceptButtonComp gigId={gigId!} price={Number(gig.price || 0)} onAccepted={handleStatusChange} />
          )}

          {/* A set price: the helper's one-tap yes, in the same place. */}
          {launchFeatures.openGigs && setPrice && !scoped && !isMyGig && (
            <SetPriceOffer gigId={gigId!} gigStatus={gigStatus} price={Number(gig.price || 0)} currentUserId={currentUserId} readKey={gig.read_key}
              onChanged={handleStatusChange} onOpenChat={handleOpenChat} refreshKey={gigReads} />
          )}

          {/* ETA tracker when assigned. Its Share Status link is the poster's or the worker's (the API answers 403 to
              a business's team members). */}
          {(gigStatus === 'assigned' || gigStatus === 'in_progress') && (isPoster || iAmWorker) && (
            <ETATrackerComp gig={gig} socket={socket} />
          )}

          {/* Active task panel for in-progress gigs */}
          {(gigStatus === 'assigned' || gigStatus === 'in_progress') && (isMyGig || iAmWorker) && (
            <ActiveTaskPanel
              currentUserId={currentUserId}
              gig={gig}
              isOwner={isMyGig}
              asBusiness={asBusiness}
              isWorker={iAmWorker}
              socket={socket}
              onOpenChat={handleOpenChat}
              onCancel={() => completionFlowRef.current?.openCancelModal()}
              onStatusChange={handleStatusChange}
            />
          )}

          <CompletionFlow
            ref={completionFlowRef}
            gigId={gigId!}
            gig={gig}
            isOwner={isMyGig}
            asBusiness={asBusiness}
            isWorker={iAmWorker}
            currentUserId={currentUserId}
            gigStatus={gigStatus}
            paymentLifecycleStatus={paymentStatus || 'none'}
            onStatusChange={handleStatusChange}
            onOpenChat={handleOpenChat}
          />

          {launchFeatures.openGigs && <QASection
            gigId={gigId!}
            isMyGig={isMyGig}
            currentUserId={currentUserId}
            canAsk={['open', 'assigned', 'in_progress'].includes(gigStatus)}
          />}

          {/* Only the poster and the worker can read change requests (the API
              answers 403 to anyone else). Mounting it once someone becomes the
              worker also gives them a fresh read, not the earlier refusal. */}
          {(isPoster || iAmWorker) && (
            <ChangeOrdersSection
              gigId={gigId!}
              isMyGig={isPoster}
              iAmWorker={iAmWorker}
              currentUserId={currentUserId}
              paymentId={gig?.payment_id}
              paymentStatus={gig?.payment_status}
              newPriceElsewhere={newPriceHere}
            />
          )}
        </div>

        {/* ── Right column (1/3) ── */}
        <div className="space-y-6">
          {/* Offers / Bids panel */}
          {newPriceHere && (
            <NewPrice gigId={gigId!} price={Number(gig.price || 0)} assigned={gigStatus === 'assigned'} isPoster={isMyGig}
              isWorker={iAmWorker} keepsPrice={Boolean(gig.private_visit)} currentUserId={currentUserId} onChanged={handleStatusChange} refreshKey={gigReads} />
          )}

          {scope && isMyGig && gig.price_style !== 'need_now' && <PosterCard onAsked={setAskedBid} gigId={gigId!} setPrice={setPrice} category={gig.category} rows={gig.requirements} open={gigStatus === 'open'} />}

          {scoped && !isMyGig && (
            <ScopedBid gig={bidGigOf(gig)} currentUserId={currentUserId} onChanged={handleStatusChange} onOpenChat={handleOpenChat} refreshKey={gigReads} />
          )}

          {launchFeatures.openGigs && setPrice && isMyGig && <OfferPicks asked={asked} gigId={gigId!} gigStatus={gigStatus} refreshKey={gigReads} compare={scope} />}

          {launchFeatures.openGigs && !setPrice && (engagementMode === 'curated_offers' || engagementMode === 'quotes') && isMyGig && (
            <div className="bg-white border border-gray-200 rounded-2xl p-5">
              {offersUnavailable ? (
                <ErrorState message="Couldn't load the latest offers. Try again before picking someone." onRetry={() => void loadOffers()} />
              ) : (
                <OffersPanelV2Comp
                  // One recommendation, on Compare bids: this list keeps the server's order and calls none of them the best.
                  offers={scope ? offersV2.map((offer) => ({ ...offer, is_recommended: false, match_rank: null })) : offersV2}
                  gig={gig}
                  onAcceptOffer={handleAcceptOffer}
                  onDeclineOffer={handleDeclineOffer}
                  loading={offersLoading}
                  acceptLabel={scope ? 'See this bid' : undefined}
                />
              )}
            </div>
          )}

          {launchFeatures.openGigs && !setPrice && (engagementMode === 'curated_offers' || engagementMode === 'quotes') && !scoped && !isMyGig && (
            <BidPanel
              gigId={gigId!}
              gigStatus={gigStatus}
              gigPrice={Number(gig.price || 0)}
              quotes={engagementMode === 'quotes'}
              isOwner={false}
              currentUserId={currentUserId}
              readKey={gig.read_key}
              onBidChange={handleStatusChange}
              onOpenChat={handleOpenChat}
            />
          )}

          <PaymentSection
                actorId={currentUserId}
                onChanged={handleStatusChange}
            gigId={gigId!}
            gigPrice={Number(gig.price || 0)}
            isOwner={isMyGig}
            isWorker={iAmWorker}
            paymentStatusFromGig={paymentStatus || 'none'}
            onHoldNote={setHoldNote}
          />
        </div>
      </div>
    </div>
  );
}

// ─── Page Export ──────────────────────────────────────────────────────

export default function GigDetailV2Page() {
  usePaymentRedirectCleanup();
  const { id } = useParams<{ id: string }>();
  return (
    <Suspense>
      <GigDetailV2Content key={id} />
    </Suspense>
  );
}
