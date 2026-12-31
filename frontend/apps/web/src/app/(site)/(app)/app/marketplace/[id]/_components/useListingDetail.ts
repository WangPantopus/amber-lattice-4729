'use client';

import { useState, useEffect, useCallback, useRef } from 'react';
import { useParams, useRouter } from 'next/navigation';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import * as api from '@pantopus/api';
import { getAuthToken } from '@pantopus/api';
import { buildListingShareUrl } from '@pantopus/utils';
import { toast } from '@/components/ui/toast-store';
import { shareStore } from '@/components/chat/send/share-store';
import { confirmStore } from '@/components/ui/confirm-store';
import { handoverOf } from '@/components/deals/items/useHandover';
import { useNotices } from '@/components/deals/useNotices';
import { changeListingStatus } from '@/lib/listingStatus';
import { askBeforeEndingTrade } from '@/components/trades/endsTrade';
import { TRADES_KEY } from '@/components/trades/useTrades';
import { REFRESH_COOLDOWN_DAYS, STATUS_OPTIONS } from './listing-detail.types';
import type { ListingDetail, ListingQuestion, ListingStatus, User } from '@pantopus/types';
import type { ListingOffer } from '@pantopus/api';
import { fetchMe } from '@/lib/me';
import { savedChanged, savedToast } from '@/components/saved/saved';
import { listingDollars } from '@/lib/listingPrice';

export function useListingDetail() {
  const router = useRouter();
  const params = useParams();
  const listingId = params.id as string;

  // ── Core state ─────────────────────────────────────────────
  const [listing, setListing] = useState<ListingDetail | null>(null);
  const [user, setUser] = useState<User | null>(null);
  const [loading, setLoading] = useState(true);
  const [viewerError, setViewerError] = useState<string | null>(null);
  // A listing load that failed for any reason but "not found": the page can't say the listing is gone.
  const [loadError, setLoadError] = useState<string | null>(null);

  // Message modal
  const [showMessageModal, setShowMessageModal] = useState(false);
  const [messageText, setMessageText] = useState('');
  const [sendingMessage, setSendingMessage] = useState(false);

  // Report modal
  const [showReportModal, setShowReportModal] = useState(false);

  // Q&A state
  const [questions, setQuestions] = useState<ListingQuestion[]>([]);
  const [questionsLoading, setQuestionsLoading] = useState(false);
  const [questionsError, setQuestionsError] = useState<string | null>(null);
  const questionRequest = useRef(0);
  const questionScope = useRef(listingId);
  questionScope.current = listingId;

  useEffect(() => {
    const requests = questionRequest;
    setQuestions([]);
    setQuestionsError(null);
    return () => { requests.current++; };
  }, [listingId]);

  // Refresh state
  const [refreshing, setRefreshing] = useState(false);

  // Offer state
  const [showOfferModal, setShowOfferModal] = useState(false);
  const [existingOffer, setExistingOffer] = useState<ListingOffer | null>(null);
  /** The newest one, also once it is over: a buyer reads what became of it. */
  const [lastOffer, setLastOffer] = useState<ListingOffer | null>(null);
  /** The one whose handover is under way, or ended a moment ago, for either of its two people. */
  const [handover, setHandover] = useState<api.dealItems.SeenOffer | null>(null);
  // Offers still waiting on the seller or the handoff (the seller's "View Offers" count). For a seller the
  // offers read returns every offer on the listing; the listing payload carries no offer count.
  const [openOfferCount, setOpenOfferCount] = useState(0);
  /** A sale that is done and that this person hasn't said anything about yet. */
  const [toReview, setToReview] = useState<ListingOffer | null>(null);

  const isOwner = !!(user?.id && listing?.user_id && String(user.id) === String(listing.user_id));

  // ── Fetch data ─────────────────────────────────────────────
  const fetchUser = useCallback(async () => {
    try {
      const currentUser = await fetchMe();
      if (!currentUser?.id) throw new Error("Account unavailable");
      setUser(currentUser);
      setViewerError(null);
      return currentUser;
    } catch {
      setUser(null);
      setViewerError("Couldn't load your account. Try again to see the right listing actions.");
      return null;
    }
  }, []);

  const fetchListing = useCallback(async () => {
    if (!listingId) return;
    try {
      const result = await api.listings.getListing(listingId);
      setListing(((result as Record<string, any>)?.listing ?? result) as ListingDetail);
      setLoadError(null);
    } catch (err) {
      setListing(null);
      setLoadError(
        (err as { statusCode?: number })?.statusCode === 404
          ? null
          : "Couldn't load this listing. Check your connection and try again."
      );
    }
  }, [listingId]);

  const fetchQuestions = useCallback(async () => {
    if (!listingId) return;
    const request = ++questionRequest.current;
    const token = getAuthToken();
    const session = localStorage.getItem(api.AUTH_SESSION_CHANGE_KEY);
    const isCurrent = () => request === questionRequest.current
      && listingId === questionScope.current
      && token === getAuthToken()
      && session === localStorage.getItem(api.AUTH_SESSION_CHANGE_KEY);
    setQuestionsLoading(true);
    setQuestionsError(null);
    try {
      const result = await api.listings.getListingQuestions(listingId);
      if (isCurrent()) setQuestions(result?.questions || []);
    } catch {
      if (isCurrent()) setQuestionsError('Could not load questions. Please try again.');
    } finally {
      if (isCurrent()) setQuestionsLoading(false);
    }
  }, [listingId]);

  const takeOffers = useCallback((offers: ListingOffer[], userId?: string) => {
    const myOffer = offers.find(
      (o: ListingOffer) => o.buyer_id === userId && ['pending', 'countered', 'accepted'].includes(o.status)
    );
    setExistingOffer(myOffer || null);
    setHandover(handoverOf(offers));
    setToReview(offers.find((o: ListingOffer) => o.status === 'completed' && o.review_left === false) ?? null);
    setLastOffer(offers.filter((o: ListingOffer) => o.buyer_id === userId).sort((a, b) => Date.parse(b.updated_at) - Date.parse(a.updated_at))[0] ?? null);
    setOpenOfferCount(
      offers.filter((o: ListingOffer) => ['pending', 'countered', 'accepted'].includes(o.status)).length
    );
  }, []);

  const fetchExistingOffer = useCallback(async (userId?: string) => {
    if (!listingId) return;
    try {
      takeOffers((await api.listings.getListingOffers(listingId)).offers, userId);
    } catch {
      setExistingOffer(null);
      setOpenOfferCount(0);
    }
  }, [listingId, takeOffers]);

  const retryLoad = useCallback(async () => {
    setLoading(true);
    const [currentUser] = await Promise.all([fetchUser(), fetchListing()]);
    if (currentUser?.id) await fetchExistingOffer(currentUser.id);
    setLoading(false);
  }, [fetchUser, fetchListing, fetchExistingOffer]);

  /** The listing and this person's offer on it, read again; what is open stays open. */
  const refreshOffer = useCallback(async () => {
    await Promise.all([fetchListing(), user?.id ? fetchExistingOffer(user.id) : null]);
  }, [fetchListing, fetchExistingOffer, user?.id]);

  // What was agreed goes on without them: a hold that Pantopus places, or the seller's step. Read again with its notice, and when the window
  // comes back; when that fails, what stands here stays.
  const agreed = existingOffer?.status === 'accepted';
  const lookAgain = useCallback(() => { api.listings.getListingOffers(listingId).then(({ offers }) => takeOffers(offers, user?.id), () => {}); }, [listingId, takeOffers, user?.id]);
  useNotices(agreed, lookAgain);
  useEffect(() => {
    if (!agreed) return undefined;
    const back = () => { if (document.visibilityState === 'visible') lookAgain(); };
    document.addEventListener('visibilitychange', back);
    return () => document.removeEventListener('visibilitychange', back);
  }, [agreed, lookAgain]);

  const handleOfferSent = useCallback(async () => {
    setShowOfferModal(false);
    await refreshOffer();
  }, [refreshOffer]);

  useEffect(() => {
    const token = getAuthToken();
    if (!token) { router.push('/login'); return; }

    setLoading(true);
    Promise.all([fetchUser(), fetchListing(), fetchQuestions()]).then(([u]) => {
      if (u?.id) fetchExistingOffer(u.id);
    }).finally(() => setLoading(false));
  }, [fetchUser, fetchListing, fetchQuestions, fetchExistingOffer, router]);

  // ── Actions ────────────────────────────────────────────────
  const queryClient = useQueryClient();
  const saveMutation = useMutation({
    mutationFn: (saved: boolean) => api.listings.toggleSave(listingId, saved),
    onMutate: () => {
      const wasSaved = listing?.userHasSaved ?? false;
      setListing((prev) => {
        if (!prev) return prev;
        return {
          ...prev,
          userHasSaved: !wasSaved,
          save_count: wasSaved ? (prev.save_count || 1) - 1 : (prev.save_count || 0) + 1,
        };
      });
      return { wasSaved };
    },
    onSuccess: (data) => {
      // Settle on the state the server reports (as the native apps do).
      if (typeof data?.saved !== 'boolean') return;
      savedToast(data.saved, (path) => router.push(path), 'items');
      savedChanged(queryClient);
      setListing((prev) => {
        if (!prev) return prev;
        return {
          ...prev,
          userHasSaved: data.saved,
          save_count: typeof data.saveCount === 'number' ? data.saveCount : prev.save_count,
        };
      });
    },
    onError: (_err, _vars, context) => {
      if (!context) return;
      const { wasSaved } = context;
      toast.error(wasSaved ? 'Couldn’t take it off Saved. Try again.' : 'Couldn’t save this item. Try again.');
      setListing((prev) => {
        if (!prev) return prev;
        return {
          ...prev,
          userHasSaved: wasSaved,
          save_count: wasSaved ? (prev.save_count || 0) + 1 : (prev.save_count || 1) - 1,
        };
      });
    },
  });

  // One toggle at a time: a second click while the first is in flight would undo it.
  const saveInFlight = useRef(false);
  const handleSave = () => {
    if (!listing || saveInFlight.current) return;
    saveInFlight.current = true;
    saveMutation.mutate(!listing.userHasSaved, {
      onSettled: () => {
        saveInFlight.current = false;
      },
    });
  };

  const sendMessageMutation = useMutation({
    mutationFn: async (text: string) => {
      const sellerId = listing?.user_id || listing?.creator?.id;
      if (!sellerId) throw new Error('Could not identify seller');
      const { roomId } = await api.chat.createDirectChat(sellerId);
      await api.chat.sendMessage({
        roomId,
        messageText: text,
        messageType: 'listing_offer',
        metadata: {
          listingId,
          listingTitle: listing?.title,
          listingPrice: listing?.price,
          listingImage: listing?.media_urls?.[0],
        },
      });
      return { sellerId };
    },
    onMutate: () => setSendingMessage(true),
    onSuccess: ({ sellerId }) => {
      setShowMessageModal(false);
      setMessageText('');
      router.push(`/app/chat/conversation/${sellerId}`);
    },
    onError: (err: unknown) => {
      const msg = err instanceof Error ? err.message : 'Failed to send message.';
      toast.error(msg);
    },
    onSettled: () => setSendingMessage(false),
  });

  const handleSendMessage = () => {
    const text = messageText.trim();
    if (!text) return;
    sendMessageMutation.mutate(text);
  };

  const handleShare = () => {
    const price = listing?.is_free ? 'Free' : listing?.price != null ? listingDollars(listing.price) : '';
    const title = listing?.title || 'Listing';
    shareStore.open({ kind: 'listing', id: listingId, title, text: `${title}${price ? ` — ${price}` : ''} on Pantopus`, url: buildListingShareUrl(listingId) });
  };

  const handleStatusChange = async (status: string) => {
    // During a trade, any of these ends it, so that is what is asked.
    const trade = await askBeforeEndingTrade(listingId, status, () => { void queryClient.invalidateQueries({ queryKey: TRADES_KEY }); });
    if (trade === 'no') return;
    // Sold and archived take the listing off the marketplace (browse lists active listings only), so ask first.
    if (trade === 'none' && (status === 'sold' || status === 'archived')) {
      const yes = await confirmStore.open({
        title: status === 'sold' ? 'Mark this listing sold?' : 'Archive this listing?',
        description: 'It comes off the marketplace and stops taking offers.',
        confirmLabel: status === 'sold' ? 'Mark sold' : 'Archive',
        variant: status === 'sold' ? 'primary' : 'destructive',
      });
      if (!yes) return;
    }
    try {
      if (!(await changeListingStatus(listingId, status as ListingStatus))) return;
      // With the offers: a sale's card above says that it is off sale, or whom it is kept for, and that may be over now.
      await refreshOffer();
      void queryClient.invalidateQueries({ queryKey: TRADES_KEY });
      toast.success(`Listing marked ${status.replace(/_/g, ' ')}.`);
    } catch (err) {
      toast.error(err instanceof Error && err.message ? err.message : 'Failed to update status.');
      // Refused: the listing stands differently now, such as sold while its buyer's card payment goes through.
      if ((err as { statusCode?: number } | null)?.statusCode === 409) await refreshOffer();
    }
  };

  const handleShareToFeed = async () => {
    try {
      await api.listings.shareToFeed(listingId, { content: `Check out: ${listing?.title}` });
      toast.success('Shared nearby!');
    } catch (err) {
      toast.error(err instanceof Error && err.message ? err.message : 'Failed to share.');
    }
  };

  type ReportReason = 'spam' | 'prohibited' | 'counterfeit' | 'scam' | 'other';
  const handleReport = async (reason: string, details?: string) => {
    try {
      await api.listings.reportListing(listingId, { reason: reason as ReportReason, details });
      toast.success('Report submitted. Thank you.');
    } catch (err) {
      toast.error('Failed to submit report.');
      throw err;
    }
  };

  // ── Refresh handler ──────────────────────────────────────────
  const handleRefresh = async () => {
    setRefreshing(true);
    try {
      await api.listings.refreshListing(listingId);
      await fetchListing();
    } catch (err: unknown) {
      toast.error(err instanceof Error ? err.message : 'Failed to refresh listing.');
    } finally {
      setRefreshing(false);
    }
  };

  const canRefresh = isOwner && listing && (() => {
    if (!listing.last_refreshed_at) return true;
    const diff = Date.now() - new Date(listing.last_refreshed_at).getTime();
    return diff >= REFRESH_COOLDOWN_DAYS * 86400000;
  })();

  // ── Q&A handlers ───────────────────────────────────────────
  const handleAskQuestion = async (questionText: string) => {
    try {
      await api.listings.askListingQuestion(listingId, questionText);
      await fetchQuestions();
    } catch (err: unknown) {
      toast.error(err instanceof Error ? err.message : 'Failed to post question');
      throw err;
    }
  };

  const handleAnswerQuestion = async (questionId: string, answerText: string) => {
    try {
      await api.listings.answerListingQuestion(listingId, questionId, answerText);
      await fetchQuestions();
    } catch (err: unknown) {
      toast.error(err instanceof Error ? err.message : 'Failed to answer');
      throw err;
    }
  };

  const handleUpvote = async (questionId: string) => {
    try { await api.listings.toggleUpvoteListingQuestion(listingId, questionId); await fetchQuestions(); } catch {}
  };

  const handlePin = async (questionId: string) => {
    try { await api.listings.togglePinListingQuestion(listingId, questionId); await fetchQuestions(); } catch {}
  };

  const handleDeleteQuestion = async (questionId: string) => {
    const yes = await confirmStore.open({ title: 'Delete this question?', description: 'This action cannot be undone.', confirmLabel: 'Delete', variant: 'destructive' });
    if (!yes) return;
    try { await api.listings.deleteListingQuestion(listingId, questionId); await fetchQuestions(); } catch {}
  };

  return {
    // State
    listing,
    user,
    loading,
    loadError,
    viewerError,
    retryLoad,
    /** The item read again in place: nothing on the page is taken down while it loads. */
    reread: fetchListing,
    listingId,
    isOwner,
    questions,
    questionsLoading,
    questionsError,
    retryQuestions: fetchQuestions,
    refreshing,
    canRefresh: !!canRefresh,

    // Message modal state
    showMessageModal,
    setShowMessageModal,
    messageText,
    setMessageText,
    sendingMessage,

    // Report modal state
    showReportModal,
    setShowReportModal,

    // Offer modal state
    showOfferModal,
    setShowOfferModal,
    existingOffer,
    lastOffer,
    handover,
    toReview,
    openOfferCount,
    handleOfferSent,
    refreshOffer,

    // Actions
    handleSave,
    handleSendMessage,
    handleShare,
    handleStatusChange,
    handleShareToFeed,
    handleReport,
    handleRefresh,

    // Q&A actions
    handleAskQuestion,
    handleAnswerQuestion,
    handleUpvote,
    handlePin,
    handleDeleteQuestion,

    // Navigation
    router,
  };
}
