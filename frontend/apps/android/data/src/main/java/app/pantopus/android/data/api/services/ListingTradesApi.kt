@file:Suppress("PackageNaming")

package app.pantopus.android.data.api.services

import app.pantopus.android.data.api.models.trades.CreateTradeBody
import app.pantopus.android.data.api.models.trades.TradeRespondBody
import app.pantopus.android.data.api.models.trades.TradeResponse
import app.pantopus.android.data.api.models.trades.TradeSwappedBody
import app.pantopus.android.data.api.models.trades.TradesResponse
import retrofit2.http.Body
import retrofit2.http.GET
import retrofit2.http.POST
import retrofit2.http.Path

/** Trades of one item for another: `backend/routes/listings.js` and `trades.js`, as docs/product/trades/api.md says. */
interface ListingTradesApi {
    @GET("api/listings/{listingId}/trades")
    suspend fun list(
        @Path("listingId") listingId: String,
    ): TradesResponse

    @POST("api/listings/{listingId}/trades")
    suspend fun create(
        @Path("listingId") listingId: String,
        @Body body: CreateTradeBody,
    ): TradeResponse

    @POST("api/trades/{tradeId}/respond")
    suspend fun respond(
        @Path("tradeId") tradeId: String,
        @Body body: TradeRespondBody,
    ): TradeResponse

    /** Takes back an offer, or calls off a trade after a yes. */
    @POST("api/trades/{tradeId}/cancel")
    suspend fun cancel(
        @Path("tradeId") tradeId: String,
    ): TradeResponse

    @POST("api/trades/{tradeId}/swapped")
    suspend fun swapped(
        @Path("tradeId") tradeId: String,
        @Body body: TradeSwappedBody,
    ): TradeResponse
}
