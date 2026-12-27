@file:Suppress("PackageNaming")

package app.pantopus.android.data.api.services

import app.pantopus.android.data.api.models.deals.HandoverCodeDto
import app.pantopus.android.data.api.models.deals.HandoverTimeBody
import app.pantopus.android.data.api.models.deals.KeptOffersResponse
import app.pantopus.android.data.api.models.deals.LetGoBody
import app.pantopus.android.data.api.models.deals.ProblemBody
import app.pantopus.android.data.api.models.deals.SeenTotalBody
import app.pantopus.android.data.api.models.deals.TypedCodeBody
import app.pantopus.android.data.api.models.listing_offers.CompleteListingOfferBody
import okhttp3.ResponseBody
import retrofit2.http.Body
import retrofit2.http.GET
import retrofit2.http.POST
import retrofit2.http.Path

/**
 * An item that is kept for its buyer (`backend/routes/listingOffers.js`; docs/product/deal-agent/09-commitment-contract.md,
 * section 5). What a step did is read from the page afterwards, so the answers to them aren't. Without `deal_reserve` the
 * steps answer 404 and the offers have no `reservation`.
 */
interface HandoverApi {
    @GET("api/listings/{listingId}/offers")
    suspend fun offers(
        @Path("listingId") listingId: String,
    ): KeptOffersResponse

    @POST("api/listings/{listingId}/offers/{offerId}/let-go")
    suspend fun letGo(
        @Path("listingId") listingId: String,
        @Path("offerId") offerId: String,
        @Body body: LetGoBody,
    ): ResponseBody

    @POST("api/listings/{listingId}/offers/{offerId}/problem")
    suspend fun problem(
        @Path("listingId") listingId: String,
        @Path("offerId") offerId: String,
        @Body body: ProblemBody,
    ): ResponseBody

    /** Another time is suggested, answered or taken back. The same one sent again answers the same. */
    @POST("api/listings/{listingId}/offers/{offerId}/time")
    suspend fun time(
        @Path("listingId") listingId: String,
        @Path("offerId") offerId: String,
        @Body body: HandoverTimeBody,
    ): ResponseBody

    /** [say]: `dont-have`, `still-have` or `handed-over`. */
    @POST("api/listings/{listingId}/offers/{offerId}/{say}")
    suspend fun say(
        @Path("listingId") listingId: String,
        @Path("offerId") offerId: String,
        @Path("say") say: String,
    ): ResponseBody

    /** The sale is done. With a card held it is the buyer's yes, and the only tap that charges it. */
    @POST("api/listings/{listingId}/offers/{offerId}/complete")
    suspend fun complete(
        @Path("listingId") listingId: String,
        @Path("offerId") offerId: String,
        @Body body: CompleteListingOfferBody,
    ): ResponseBody

    @POST("api/listings/{listingId}/offers/{offerId}/code")
    suspend fun code(
        @Path("listingId") listingId: String,
        @Path("offerId") offerId: String,
        @Body body: SeenTotalBody,
    ): HandoverCodeDto

    /** The seller types the buyer's code: it charges their card. */
    @POST("api/listings/{listingId}/offers/{offerId}/code/confirm")
    suspend fun confirmCode(
        @Path("listingId") listingId: String,
        @Path("offerId") offerId: String,
        @Body body: TypedCodeBody,
    ): ResponseBody
}
