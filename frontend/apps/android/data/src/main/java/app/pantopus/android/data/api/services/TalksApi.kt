@file:Suppress("PackageNaming")

package app.pantopus.android.data.api.services

import app.pantopus.android.data.api.models.deals.TalkBeginBody
import app.pantopus.android.data.api.models.deals.TalkDto
import app.pantopus.android.data.api.models.deals.TalkListResponse
import app.pantopus.android.data.api.models.deals.TalkPreviewBody
import app.pantopus.android.data.api.models.deals.TalkPreviewResponse
import app.pantopus.android.data.api.models.deals.TalkStepBody
import okhttp3.ResponseBody
import retrofit2.http.Body
import retrofit2.http.GET
import retrofit2.http.POST
import retrofit2.http.PUT
import retrofit2.http.Path
import retrofit2.http.Url

/**
 * Offers for discussion (`backend/routes/gigTalks.js`; docs/product/deal-agent/05-negotiation-contract.md, section 4). Beginning
 * one answers 404 while `deal_negotiation` is off; reading, passing and finishing one that is there go on.
 */
interface TalksApi {
    @GET("api/gigs/{gigId}/talks")
    suspend fun list(
        @Path("gigId") gigId: String,
    ): TalkListResponse

    @GET("api/gigs/{gigId}/talks/{talkId}")
    suspend fun page(
        @Path("gigId") gigId: String,
        @Path("talkId") talkId: String,
    ): TalkDto

    @POST("api/gigs/{gigId}/talks/preview")
    suspend fun preview(
        @Path("gigId") gigId: String,
        @Body body: TalkPreviewBody,
    ): TalkPreviewResponse

    @POST("api/gigs/{gigId}/talks")
    suspend fun begin(
        @Path("gigId") gigId: String,
        @Body body: TalkBeginBody,
    ): TalkDto

    /** [step]: `offer`, `ask`, `answer`, `agree` or `pass`. */
    @POST("api/gigs/{gigId}/talks/{talkId}/{step}")
    suspend fun step(
        @Path("gigId") gigId: String,
        @Path("talkId") talkId: String,
        @Path("step") step: String,
        @Body body: TalkStepBody,
    ): TalkDto

    @POST("api/gigs/{gigId}/talks/{talkId}/take-over")
    suspend fun takeOver(
        @Path("gigId") gigId: String,
        @Path("talkId") talkId: String,
    ): TalkDto

    /** Settled terms as today's bid, at the address and with the body the server gave. */
    @POST
    suspend fun sendBid(
        @Url path: String,
        @Body body: Map<String, @JvmSuppressWildcards Any?>,
    ): ResponseBody

    @PUT
    suspend fun changeBid(
        @Url path: String,
        @Body body: Map<String, @JvmSuppressWildcards Any?>,
    ): ResponseBody
}
