package app.pantopus.android.data.api.services

import app.pantopus.android.data.api.models.common.RawJson
import app.pantopus.android.data.api.models.deals.AskSellerBody
import app.pantopus.android.data.api.models.deals.AskSellerResponse
import app.pantopus.android.data.api.models.deals.AudiencesDto
import app.pantopus.android.data.api.models.deals.ItemBlockDto
import app.pantopus.android.data.api.models.deals.ItemQuestionsDto
import app.pantopus.android.data.api.models.deals.OfferInboxDto
import app.pantopus.android.data.api.models.deals.PrivatePreviewDto
import app.pantopus.android.data.api.models.deals.QuestionDoneDto
import app.pantopus.android.data.api.models.deals.SellingDto
import retrofit2.http.Body
import retrofit2.http.GET
import retrofit2.http.POST
import retrofit2.http.PUT
import retrofit2.http.Path
import retrofit2.http.Query
import retrofit2.http.Url

/**
 * What a listing has, for a private match (docs/product/deal-agent/08-private-matches-contract.md, sections 5 and 6;
 * `backend/routes/privateItems.js`). Everything else about it stays under `api/dispatch/goods`. 404 while `deal_private` is off.
 */
@Suppress("TooManyFunctions") // one function per request
interface PrivateItemsApi {
    @GET("api/listings/private/{id}/item")
    suspend fun item(
        @Path("id") id: String,
    ): ItemBlockDto

    @PUT("api/listings/private/{id}/item")
    suspend fun saveItem(
        @Path("id") id: String,
        @Body body: RawJson,
    ): ItemBlockDto

    @POST("api/listings/private/{id}/ask")
    suspend fun ask(
        @Path("id") id: String,
        @Body body: AskSellerBody,
    ): AskSellerResponse

    @GET("api/listings/private/{id}/ask")
    suspend fun questions(
        @Path("id") id: String,
    ): ItemQuestionsDto

    @POST("api/listings/private/{id}/ask/{key}/answer")
    suspend fun answerQuestion(
        @Path("id") id: String,
        @Path("key") key: String,
        @Body body: RawJson,
    ): QuestionDoneDto

    @POST("api/listings/private/{id}/ask/{key}/skip")
    suspend fun skipQuestion(
        @Path("id") id: String,
        @Path("key") key: String,
        @Body body: RawJson = RawJson("{}"),
    ): QuestionDoneDto

    @GET("api/listings/audiences")
    suspend fun audiences(
        @Query("category") category: String,
        @Query("free") free: Int,
    ): AudiencesDto

    @POST("api/listings/private/preview")
    suspend fun preview(
        @Body body: RawJson,
    ): PrivatePreviewDto

    /** One step of what a review's button does, at the address the server named for it. */
    @POST
    suspend fun step(
        @Url path: String,
        @Body body: RawJson,
    ): RawJson

    @GET("api/listings/selling")
    suspend fun selling(): SellingDto

    /** An answer to an offer, at the address the server named for it. */
    @POST
    suspend fun answer(
        @Url path: String,
        @Body body: RawJson,
    )

    @GET("api/listings/private/{id}/inbox")
    suspend fun inbox(
        @Path("id") id: String,
    ): OfferInboxDto
}
