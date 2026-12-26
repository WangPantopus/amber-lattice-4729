@file:Suppress("PackageNaming")

package app.pantopus.android.data.api.services

import app.pantopus.android.data.api.models.common.RawJson
import app.pantopus.android.data.api.models.deals.ItemTalkDto
import app.pantopus.android.data.api.models.deals.ItemTalkListDto
import app.pantopus.android.data.api.models.deals.ItemTalkPreviewBody
import app.pantopus.android.data.api.models.deals.ItemTalkPreviewDto
import app.pantopus.android.data.api.models.deals.ItemTalkStepBody
import okhttp3.ResponseBody
import retrofit2.http.Body
import retrofit2.http.GET
import retrofit2.http.POST
import retrofit2.http.Path
import retrofit2.http.Url

/**
 * Offers for discussion about an item (docs/product/deal-agent/07-items-contract.md, section 9; `backend/routes/listingItems.js`).
 * One that is there can be read, passed on and taken over whatever the switches say.
 */
interface ItemTalksApi {
    /** `GET /api/listings/:id/talks`: a buyer's own one, or that one can begin. */
    @GET("api/listings/{id}/talks")
    suspend fun list(
        @Path("id") listingId: String,
    ): ItemTalkListDto

    @GET("api/listings/{id}/talks/{talkId}")
    suspend fun page(
        @Path("id") listingId: String,
        @Path("talkId") talkId: String,
    ): ItemTalkDto

    /** What an offer says and comes to. Stores nothing, tells nobody. */
    @POST("api/listings/{id}/talks/preview")
    suspend fun preview(
        @Path("id") listingId: String,
        @Body body: ItemTalkPreviewBody,
    ): ItemTalkPreviewDto

    /** A buyer's first offer for discussion, or a seller's answer to a waiting offer. */
    @POST("api/listings/{id}/talks")
    suspend fun begin(
        @Path("id") listingId: String,
        @Body body: ItemTalkStepBody,
    ): ItemTalkDto

    /** `offer`, `agree` or `pass`, about the page that was on the screen. */
    @POST("api/listings/{id}/talks/{talkId}/{step}")
    suspend fun step(
        @Path("id") listingId: String,
        @Path("talkId") talkId: String,
        @Path("step") step: String,
        @Body body: ItemTalkStepBody,
    ): ItemTalkDto

    /** From now on this person writes here, and their Pantopus doesn't. */
    @POST("api/listings/{id}/talks/{talkId}/take-over")
    suspend fun takeOver(
        @Path("id") listingId: String,
        @Path("talkId") talkId: String,
    ): ItemTalkDto

    /** What was settled, as the buyer's own offer: exactly as the server wrote it down. */
    @POST
    suspend fun sendOffer(
        @Url path: String,
        @Body body: RawJson,
    ): ResponseBody
}
