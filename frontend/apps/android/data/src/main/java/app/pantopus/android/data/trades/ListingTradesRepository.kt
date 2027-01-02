@file:Suppress("PackageNaming")

package app.pantopus.android.data.trades

import app.pantopus.android.data.api.models.trades.CreateTradeBody
import app.pantopus.android.data.api.models.trades.TradeRespondBody
import app.pantopus.android.data.api.models.trades.TradeResponse
import app.pantopus.android.data.api.models.trades.TradeSwappedBody
import app.pantopus.android.data.api.models.trades.TradesResponse
import app.pantopus.android.data.api.net.NetworkResult
import app.pantopus.android.data.api.net.safeApiCall
import app.pantopus.android.data.api.services.ListingTradesApi
import javax.inject.Inject
import javax.inject.Singleton

/** The trade addresses in the [NetworkResult] taxonomy. A lost answer is safe to ask again. */
@Singleton
class ListingTradesRepository
    @Inject
    constructor(
        private val api: ListingTradesApi,
    ) {
        suspend fun list(listingId: String): NetworkResult<TradesResponse> = safeApiCall { api.list(listingId) }

        suspend fun offer(
            listingId: String,
            offeredListingIds: List<String>,
            message: String?,
            cashSupplement: Double?,
        ): NetworkResult<TradeResponse> = safeApiCall { api.create(listingId, CreateTradeBody(offeredListingIds, message, cashSupplement)) }

        suspend fun accept(tradeId: String): NetworkResult<TradeResponse> = safeApiCall { api.respond(tradeId, TradeRespondBody("accept")) }

        suspend fun decline(tradeId: String): NetworkResult<TradeResponse> =
            safeApiCall { api.respond(tradeId, TradeRespondBody("decline")) }

        /** Takes back an offer, or calls off a trade after a yes. */
        suspend fun cancel(tradeId: String): NetworkResult<TradeResponse> = safeApiCall { api.cancel(tradeId) }

        suspend fun swapped(tradeId: String): NetworkResult<TradeResponse> = safeApiCall { api.swapped(tradeId, TradeSwappedBody("yes")) }

        suspend fun notYet(tradeId: String): NetworkResult<TradeResponse> =
            safeApiCall { api.swapped(tradeId, TradeSwappedBody("not_yet")) }

        suspend fun takeBackSwapped(tradeId: String): NetworkResult<TradeResponse> =
            safeApiCall { api.swapped(tradeId, TradeSwappedBody("take_back")) }
    }
