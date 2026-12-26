@file:Suppress("PackageNaming")

package app.pantopus.android.data.listing_offers

import app.pantopus.android.data.api.models.listing_offers.AcceptListingOfferBody
import app.pantopus.android.data.api.models.listing_offers.CompleteListingOfferBody
import app.pantopus.android.data.api.models.listing_offers.CounterListingOfferBody
import app.pantopus.android.data.api.models.listing_offers.CreateListingOfferBody
import app.pantopus.android.data.api.models.listing_offers.ListingConfirmDto
import app.pantopus.android.data.api.models.listing_offers.ListingOfferDto
import app.pantopus.android.data.api.models.listing_offers.ListingOfferResponseEnvelope
import app.pantopus.android.data.api.models.listing_offers.ListingOffersResponse
import app.pantopus.android.data.api.net.NetworkResult
import app.pantopus.android.data.api.net.safeApiCall
import app.pantopus.android.data.api.services.ListingOffersApi
import javax.inject.Inject
import javax.inject.Singleton

/**
 * Wraps the per-listing offer routes under `/api/listings/:listingId/offers`
 * in the [NetworkResult] taxonomy. Mirrors the iOS
 * `ListingOffersEndpoints` helper.
 */
@Singleton
class ListingOffersRepository
    @Inject
    constructor(
        private val api: ListingOffersApi,
    ) {
        suspend fun listOffers(listingId: String): NetworkResult<ListingOffersResponse> = safeApiCall { api.listOffers(listingId) }

        suspend fun create(
            listingId: String,
            amount: Double?,
            message: String?,
        ): NetworkResult<ListingOfferResponseEnvelope> =
            safeApiCall { api.createOffer(listingId, CreateListingOfferBody(amount = amount, message = message)) }

        /** A yes counts for the offer that was read: its `terms_key` goes along. */
        suspend fun accept(
            listingId: String,
            offer: ListingOfferDto,
        ): NetworkResult<ListingOfferResponseEnvelope> = accept(listingId, offer.id, offer.view?.termsKey)

        suspend fun accept(
            listingId: String,
            offerId: String,
            termsKey: String?,
            /** A buyer's second yes, to a price over what they said they'd pay. */
            overLimit: Boolean = false,
        ): NetworkResult<ListingOfferResponseEnvelope> =
            safeApiCall { api.acceptOffer(listingId, offerId, AcceptListingOfferBody(termsKey, true.takeIf { overLimit })) }

        /** Marks a sale done. [paidAnotherWay]: a card that is held is let go, and nobody is charged. */
        suspend fun finishSale(
            listingId: String,
            offerId: String,
            paidAnotherWay: Boolean = false,
        ): NetworkResult<ListingOfferResponseEnvelope> =
            safeApiCall { api.completeOffer(listingId, offerId, CompleteListingOfferBody(paidAnotherWay = true.takeIf { paidAnotherWay })) }

        /** The buyer has it: their held card is charged for exactly what [confirm] said. */
        suspend fun confirmReceived(
            listingId: String,
            offerId: String,
            confirm: ListingConfirmDto,
        ): NetworkResult<ListingOfferResponseEnvelope> =
            safeApiCall { api.completeOffer(listingId, offerId, CompleteListingOfferBody(confirm.totalCents, confirm.termsKey)) }

        suspend fun decline(
            listingId: String,
            offerId: String,
        ): NetworkResult<ListingOfferResponseEnvelope> = safeApiCall { api.declineOffer(listingId, offerId) }

        suspend fun withdraw(
            listingId: String,
            offerId: String,
        ): NetworkResult<ListingOfferResponseEnvelope> = safeApiCall { api.withdrawOffer(listingId, offerId) }

        suspend fun counter(
            listingId: String,
            offerId: String,
            amount: Double,
            message: String?,
        ): NetworkResult<ListingOfferResponseEnvelope> =
            safeApiCall {
                api.counterOffer(
                    listingId = listingId,
                    offerId = offerId,
                    body = CounterListingOfferBody(counterAmount = amount, counterMessage = message),
                )
            }
    }
