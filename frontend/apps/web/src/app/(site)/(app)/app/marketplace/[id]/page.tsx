// @ts-nocheck
'use client';

import { useEffect, useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { Frown } from 'lucide-react';
import ReportModal from '@/components/ui/ReportModal';
import ErrorState from '@/components/ui/ErrorState';
import { useListingDetail } from './_components/useListingDetail';
import { CONDITION_LABELS } from './_components/listing-detail.types';
import ListingGallery from './_components/ListingGallery';
import ListingInfo from './_components/ListingInfo';
import PriceContext from './_components/PriceContext';
import SellerSection from './_components/SellerSection';
import MeetupDeliveryCard from './_components/MeetupDeliveryCard';
import ListingActions from './_components/ListingActions';
import QASection from './_components/QASection';
import SimilarListings from './_components/SimilarListings';
import MessageSellerModal from './_components/MessageSellerModal';
import OfferModal from './_components/OfferModal';
import ReviewModal from './_components/ReviewModal';
import TradeCard from '@/components/trades/TradeCard';
import TradeOffer, { OfferWay } from '@/components/trades/TradeOffer';
import { TRADES_KEY, firstOf, tradeToShow, useTrades } from '@/components/trades/trades';
import AskCard from '@/components/deals/items/AskCard';
import { FactsCard, HandoffCard } from '@/components/deals/items/ItemParts';
import { SellCard } from '@/components/deals/items/SellSheet';
import { WaitingQuestions } from '@/components/deals/items/WaitingQuestions';
import { itemOf } from '@/components/deals/items/draft';
import ItemOffer from '@/components/deals/items/ItemOffer';
import HaveIt from '@/components/deals/items/HaveIt';
import { HandoverCard } from '@/components/deals/items/HandoverPage';
import { useItemTalkChanged } from '@/components/deals/items/useItemTalk';
import { useInbox } from '@/components/deals/items/useItems';
import MyOffer, { EndedOffer, LookAgainCard, endedWords } from '@/components/deals/items/MyOffer';
import ItemTalkWay from '@/components/deals/items/ItemTalkWay';
import { offersPath } from '@/components/deals/items/paths';
import { InfoCard } from '@/components/deals/parts';
import HeldItem from '@/components/deals/items/HeldItem';
import ChangeAudience from '@/components/deals/private/ChangeAudience';
import { webPathForAppLink } from '@/lib/appLinks';
import { launchFeatures } from '@/lib/featureFlags';
import { toast } from '@/components/ui/toast-store';
import type { ListingTrade } from '@pantopus/api';

export default function Page() {
  // With the Marketplace hidden there is no listing to look at, only what is still held for its two people.
  return launchFeatures.marketplace ? <ListingDetailPage /> : <HeldItem />;
}

function ListingDetailPage() {
  const {
    listing,
    user,
    loading,
    loadError,
    viewerError,
    retryLoad,
    listingId,
    isOwner,
    questions,
    questionsLoading,
    questionsError,
    retryQuestions,
    refreshing,
    canRefresh,

    showMessageModal,
    setShowMessageModal,
    messageText,
    setMessageText,
    sendingMessage,

    showReportModal,
    setShowReportModal,

    showOfferModal,
    setShowOfferModal,
    existingOffer,
    lastOffer,
    handover,
    openOfferCount,
    toReview,
    handleOfferSent,
    refreshOffer,

    handleSave,
    handleSendMessage,
    handleShare,
    handleStatusChange,
    handleShareToFeed,
    handleReport,
    handleRefresh,

    handleAskQuestion,
    handleAnswerQuestion,
    handleUpvote,
    handlePin,
    handleDeleteQuestion,

    router,
  } = useListingDetail();

  // Something on hold for its buyer: a card above says how it stands, or else the badge of the offer that was accepted.
  const kept = listing?.status === 'pending_pickup' && !!itemOf(listing);
  const inbox = useInbox(listingId, kept && isOwner && !handover);
  const theirs = existingOffer?.status === 'accepted' && !isOwner;
  const stands = !kept ? null : handover || theirs || inbox.isLoading ? 'above' as const : inbox.data?.offers.find((offer) => offer.status === 'accepted')?.badge ?? null;

  /** Whether terms can still be suggested first hangs on it too. */
  const talksChanged = useItemTalkChanged(listingId);
  const offerChanged = async () => { await refreshOffer(); void talksChanged(null); };
  // Their offer went while its sheet was open: the sheet closes and says so, and never turns into an empty form.
  const offerId = existingOffer?.id ?? null;
  const hadOffer = useRef(offerId);
  useEffect(() => {
    const gone = hadOffer.current && !offerId;
    hadOffer.current = offerId;
    if (!gone || !showOfferModal) return;
    setShowOfferModal(false);
    if (lastOffer && !['completed', 'withdrawn'].includes(lastOffer.status)) toast.info(endedWords(lastOffer, itemOf(listing)?.can_offer ?? false, listing?.status === 'archived'));
  }, [offerId, showOfferModal, setShowOfferModal, lastOffer, listing]);

  const client = useQueryClient();
  const [showTradeOffer, setShowTradeOffer] = useState(false);
  const [showReviewModal, setShowReviewModal] = useState(false);

  // The trades of this item that this person has a part in: offered for it, or with it.
  const trades = useTrades(listingId, !!user && !!listing).data;
  const trade = tradeToShow(trades);
  const tradesWaiting = isOwner ? (trades ?? []).filter((one) => one.side === 'owner' && one.status === 'proposed').length : 0;
  const [tradeToReview, setTradeToReview] = useState<ListingTrade | null>(null);
  // What the other one does changes the item too: read again when their trade stands differently.
  const tradeStands = trade ? `${trade.id}:${trade.status}` : null;
  const stoodAs = useRef<string | null | undefined>(undefined);
  useEffect(() => {
    if (!trades) return;
    if (stoodAs.current !== undefined && stoodAs.current !== tradeStands) void refreshOffer();
    stoodAs.current = tradeStands;
  }, [trades, tradeStands, refreshOffer]);

  // ── Loading state ──────────────────────────────────────────
  if (loading) {
    return (
      <div className="min-h-[calc(100vh-64px)] flex items-center justify-center">
        <div className="text-center">
          <div className="animate-spin rounded-full h-12 w-12 border-b-2 border-primary-600 mx-auto" />
          <p className="mt-4 text-app-text-secondary">Loading listing...</p>
        </div>
      </div>
    );
  }

  if (viewerError) {
    return <ErrorState message={viewerError} onRetry={() => void retryLoad()} />;
  }

  if (!listing && loadError) {
    return <ErrorState message={loadError} onRetry={() => void retryLoad()} />;
  }

  // ── Not found state ────────────────────────────────────────
  if (!listing) {
    return (
      <div className="min-h-[calc(100vh-64px)] flex items-center justify-center">
        <div className="text-center">
          <div className="mb-4 flex justify-center"><Frown className="w-12 h-12 text-app-text-muted" /></div>
          <h2 className="text-xl font-semibold text-app-text mb-2">Listing not found</h2>
          <p className="text-app-text-secondary mb-4">This listing may have been removed or doesn&apos;t exist.</p>
          <button onClick={() => router.push('/app/marketplace')} className="px-6 py-2 bg-primary-600 text-white rounded-lg hover:bg-primary-700 font-medium">
            Back to Marketplace
          </button>
        </div>
      </div>
    );
  }

  const images: string[] = listing.media_urls || [];
  const canTrade = !!listing.open_to_trades && !isOwner && !listing.is_wanted && listing.status === 'active' && !existingOffer;
  const offerWay = canTrade ? <OfferWay way="money" onChange={() => { setShowOfferModal(false); setShowTradeOffer(true); }} /> : null;
  const sellerName = (listing.creator?.displayName || listing.creator?.handle || 'the seller').replace(/\s+\S\.$/, '');
  const reviewedName = (isOwner ? toReview?.buyer : toReview?.seller)?.displayName || (isOwner ? 'the buyer' : 'the seller');
  // What its seller confirmed, and its hours: null while the server has none of it.
  const item = itemOf(listing);
  const offersPage = item ? offersPath(listingId) : `/app/listing-offers?${new URLSearchParams({ listingId, title: listing.title || 'Listing' })}`;
  const movedTo = (listing as { moved_to?: { line: string; link: string } } | null)?.moved_to ?? null;

  return (
    <div className="min-h-[calc(100vh-64px)]">
      <main className="max-w-4xl mx-auto px-4 sm:px-6 py-6">
        {/* Back button */}
        <button
          onClick={() => router.back()}
          className="flex items-center gap-1.5 text-sm text-app-text-secondary hover:text-app-text mb-4"
        >
          <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 19l-7-7 7-7" />
          </svg>
          Back to Marketplace
        </button>

        {/* Also while items are switched off: whoever has a card held, or waits for that money, keeps the way to it. */}
        {handover ? <HandoverCard listingId={listingId} offer={handover} seller={isOwner} marked className="mb-6" /> : null}
        {existingOffer && !isOwner && !existingOffer.view?.outdated && !handover ? <HaveIt listingId={listingId} offer={existingOffer} onChanged={refreshOffer} /> : null}
        {existingOffer && (existingOffer.view?.outdated || (item && !handover)) ? <LookAgainCard offer={existingOffer} onPress={() => setShowOfferModal(true)} /> : null}
        {item && !isOwner && !existingOffer && !handover && lastOffer ? <EndedOffer offer={lastOffer} forSale={item.can_offer} takenDown={listing.status === 'archived'} sellerId={listing.user_id || listing.creator?.id || null} /> : null}
        {item && isOwner && listing.status === 'sold' && !handover ? <div className="mb-6"><InfoCard tone="plain" title="Sold" line="See the offer you accepted." href={offersPath(listingId)} testId="item.soldTo" /></div> : null}

        {/* The notice after a sale leads here. */}
        {toReview && (
          <div className="mb-6">
            <p className="mb-2 text-center text-sm text-app-text-secondary">{`How was it with ${reviewedName}?`}</p>
            <button onClick={() => setShowReviewModal(true)}
              className="w-full flex items-center justify-center gap-2 py-3 bg-amber-50 border border-amber-300 text-amber-700 rounded-xl font-semibold text-sm hover:bg-amber-100 transition">
              &#11088; Leave a Review
            </button>
          </div>
        )}

        {/* It became a private match: for everyone else this address is "not found" (08-private-matches-contract.md, section 7). */}
        {isOwner && movedTo ? <div className="mb-6"><InfoCard title={movedTo.line} line="See the private match." href={webPathForAppLink(movedTo.link)} testId="listing.movedTo" /></div> : null}

        {isOwner && listing.taken_down_at ? <div className="mb-6"><InfoCard tone="warn" title="Pantopus took this down" line="It was reported, and a moderator took it off sale. Only you still see it, and it can’t go back on sale. If you think that’s a mistake, contact support." href="/support" testId="listing.takenDown" /></div> : null}

        <ListingGallery images={images} title={listing.title} />

        <ListingInfo listing={listing} stands={stands}>
          {trade ? <TradeCard trade={trade} waiting={tradesWaiting} offersHref={isOwner && openOfferCount + tradesWaiting > 0 ? offersPage : undefined} onChanged={() => { void refreshOffer(); }} onReview={setTradeToReview} /> : null}
        </ListingInfo>

        {item && isOwner && !movedTo && !listing.is_wanted && !listing.is_free ? <SellCard listingId={listingId} className="mb-6" /> : null}
        {item && isOwner && listing.status === 'active' ? <WaitingQuestions listingId={listingId} /> : null}
        {item && isOwner && listing.status === 'active' && !listing.is_wanted && (!listing.layer || listing.layer === 'goods') ? <ChangeAudience from={{ type: 'listing', id: listingId }} className="mb-6" /> : null}
        {item ? <FactsCard item={item} listingId={listingId} own={isOwner && !movedTo} /> : null}
        {item && !isOwner ? <AskCard listingId={listingId} item={item} onChanged={refreshOffer} /> : null}

        <PriceContext
          category={listing.category}
          condition={listing.condition}
          listingType={listing.listing_type}
          latitude={listing.latitude ?? listing.location?.latitude}
          longitude={listing.longitude ?? listing.location?.longitude}
          currentPrice={Number(listing.price) || undefined}
          isFree={listing.is_free}
        />

        {/* Nothing here changes it any more, and its link opens for nobody else. */}
        {isOwner && movedTo ? null : <ListingActions
          listing={listing}
          listingId={listingId}
          isOwner={isOwner}
          canRefresh={canRefresh}
          refreshing={refreshing}
          onSave={handleSave}
          onShare={handleShare}
          onShareToFeed={handleShareToFeed}
          onRefresh={handleRefresh}
          onStatusChange={handleStatusChange}
          onMessageSeller={() => setShowMessageModal(true)}
          onReport={() => setShowReportModal(true)}
          onMakeOffer={() => setShowOfferModal(true)}
          activeOfferCount={isOwner ? openOfferCount + tradesWaiting : 0}
          offersHref={offersPage}
          canOffer={item?.can_offer}
          listingIsFree={listing.is_free}
          hasExistingOffer={!!existingOffer}
          saysStatus={!stands}
        />}

        {item && user && !isOwner ? <ItemTalkWay listingId={listingId} className="mb-6" /> : null}

        <SellerSection listing={listing} />

        {item?.handoff || (item && isOwner && !listing.is_wanted) ? <HandoffCard item={item} listingId={listingId} own={isOwner && !movedTo} meetup={listing.meetup_preference} shown={listing.location_precision === 'exact_place'} /> : null}
        {item?.handoff ? null : (
          <MeetupDeliveryCard
            meetupPreference={listing.meetup_preference}
            deliveryAvailable={listing.delivery_available}
            isAddressAttached={listing.is_address_attached}
          />
        )}

        {isOwner && movedTo ? null : <QASection
          listing={listing}
          user={user}
          isOwner={isOwner}
          questions={questions}
          questionsLoading={questionsLoading}
          questionsError={questionsError}
          onRetryQuestions={retryQuestions}
          onAskQuestion={handleAskQuestion}
          onAnswerQuestion={handleAnswerQuestion}
          onUpvote={handleUpvote}
          onPin={handlePin}
          onDeleteQuestion={handleDeleteQuestion}
        />}

        <SimilarListings listingId={listingId} />
      </main>

      {/* Message Seller Modal */}
      {showMessageModal && (
        <MessageSellerModal
          listing={listing}
          messageText={messageText}
          sendingMessage={sendingMessage}
          onMessageTextChange={setMessageText}
          onSend={handleSendMessage}
          onClose={() => setShowMessageModal(false)}
        />
      )}

      {/* Offer Modal */}
      {existingOffer && (item || existingOffer.view) ? (
        <MyOffer
          key={existingOffer.id}
          listingId={listingId}
          title={listing.title}
          offer={existingOffer}
          zone={item?.handoff?.zone ?? existingOffer.view?.terms?.window?.zone ?? null}
          sellerId={listing.user_id || listing.creator?.id || null}
          open={showOfferModal}
          onClose={() => setShowOfferModal(false)}
          onChanged={offerChanged}
        />
      ) : item ? (
        <ItemOffer
          listingId={listingId}
          item={item}
          condition={listing.condition ? CONDITION_LABELS[listing.condition] ?? listing.condition : null}
          way={offerWay}
          open={showOfferModal}
          onClose={() => setShowOfferModal(false)}
          onSent={() => { void offerChanged(); }}
          onGone={(words) => { toast.error(words); void offerChanged(); }}
        />
      ) : showOfferModal && (
        <OfferModal
          listing={listing}
          existingOffer={existingOffer}
          way={offerWay}
          onOfferSent={handleOfferSent}
          onClose={() => setShowOfferModal(false)}
        />
      )}

      {canTrade || showTradeOffer ? (
        <TradeOffer
          listing={listing}
          seller={sellerName}
          open={showTradeOffer}
          onClose={() => setShowTradeOffer(false)}
          onMoney={() => { setShowTradeOffer(false); setShowOfferModal(true); }}
          onSent={() => { void client.invalidateQueries({ queryKey: [TRADES_KEY, listingId] }); void refreshOffer(); }}
        />
      ) : null}

      {/* Review Modal */}
      <ReviewModal
        open={showReviewModal}
        onClose={() => setShowReviewModal(false)}
        reviewedId={(isOwner ? toReview?.buyer_id : toReview?.seller_id) ?? ''}
        reviewedName={reviewedName}
        offerId={toReview?.id}
        listingId={listingId}
        context="listing_sale"
        onReviewSubmitted={() => { void refreshOffer(); }}
      />

      {tradeToReview?.other_person ? (
        <ReviewModal
          open
          onClose={() => setTradeToReview(null)}
          reviewedId={tradeToReview.other_person.id}
          reviewedName={firstOf(tradeToReview)}
          tradeId={tradeToReview.id}
          context="listing_trade"
          onReviewSubmitted={() => { void client.invalidateQueries({ queryKey: [TRADES_KEY] }); }}
        />
      ) : null}

      {/* Report Modal */}
      <ReportModal
        open={showReportModal}
        onClose={() => setShowReportModal(false)}
        onSubmit={handleReport}
        entityType="listing"
      />
    </div>
  );
}
