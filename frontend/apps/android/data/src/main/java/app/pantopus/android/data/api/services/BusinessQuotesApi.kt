@file:Suppress("TooManyFunctions")

package app.pantopus.android.data.api.services

import app.pantopus.android.data.api.models.businessquotes.AcceptBusinessQuoteRequest
import app.pantopus.android.data.api.models.businessquotes.AcceptedBusinessQuoteDto
import app.pantopus.android.data.api.models.businessquotes.AskForBusinessQuoteDto
import app.pantopus.android.data.api.models.businessquotes.AskForBusinessQuoteRequest
import app.pantopus.android.data.api.models.businessquotes.BookQuoteVisitRequest
import app.pantopus.android.data.api.models.businessquotes.BusinessQuoteBillDto
import app.pantopus.android.data.api.models.businessquotes.BusinessQuoteBillPreviewDto
import app.pantopus.android.data.api.models.businessquotes.BusinessQuoteBillRequest
import app.pantopus.android.data.api.models.businessquotes.BusinessQuoteCardResponse
import app.pantopus.android.data.api.models.businessquotes.BusinessQuoteDetailDto
import app.pantopus.android.data.api.models.businessquotes.BusinessQuotePreviewDto
import app.pantopus.android.data.api.models.businessquotes.BusinessQuotePreviewRequest
import app.pantopus.android.data.api.models.businessquotes.BusinessQuotesPageDto
import app.pantopus.android.data.api.models.businessquotes.DeclineBusinessQuoteRequest
import app.pantopus.android.data.api.models.businessquotes.MyBusinessQuotesPageDto
import app.pantopus.android.data.api.models.businessquotes.SendBusinessQuoteRequest
import app.pantopus.android.data.api.models.businessquotes.SentBusinessQuoteDto
import app.pantopus.android.data.api.models.businessquotes.WithdrawBusinessQuoteRequest
import retrofit2.http.Body
import retrofit2.http.GET
import retrofit2.http.Headers
import retrofit2.http.POST
import retrofit2.http.Path
import retrofit2.http.Query

/**
 * A business's quotes in chat (Wave C): `backend/routes/quotes.js`. Reads carry `Cache-Control: no-store` so the
 * shared disk cache never shows an old state.
 */
interface BusinessQuotesApi {
    /** `GET api/quotes/mine` (backend/routes/quotes.js:193): the customer's own quotes, newest first, without replaced ones. */
    @Headers("Cache-Control: no-store")
    @GET("api/quotes/mine")
    suspend fun mine(
        @Query("status") status: String,
        @Query("cursor") cursor: String?,
        @Query("limit") limit: Int,
    ): MyBusinessQuotesPageDto

    /** `GET api/quotes/{quoteId}`: the card and every line, for either side. 404 otherwise. */
    @Headers("Cache-Control: no-store")
    @GET("api/quotes/{quoteId}")
    suspend fun quote(
        @Path("quoteId") quoteId: String,
    ): BusinessQuoteDetailDto

    /** `GET api/businesses/{businessId}/quotes`: every quote the business sent, by where it stands. `quotes.manage` or `finance.view`. */
    @Headers("Cache-Control: no-store")
    @GET("api/businesses/{businessId}/quotes")
    suspend fun list(
        @Path("businessId") businessId: String,
        @Query("status") status: String?,
        @Query("cursor") cursor: String?,
    ): BusinessQuotesPageDto

    /** `POST api/quotes/{quoteId}/accept`: the customer says yes, or gets the deposit's invoice to pay first. */
    @POST("api/quotes/{quoteId}/accept")
    suspend fun accept(
        @Path("quoteId") quoteId: String,
        @Body request: AcceptBusinessQuoteRequest,
    ): AcceptedBusinessQuoteDto

    /** `POST api/quotes/{quoteId}/decline`: the customer says no. */
    @POST("api/quotes/{quoteId}/decline")
    suspend fun decline(
        @Path("quoteId") quoteId: String,
        @Body request: DeclineBusinessQuoteRequest,
    ): BusinessQuoteCardResponse

    /** `POST api/businesses/{businessId}/quotes/preview`: what a draft comes to. `quotes.manage`. */
    @POST("api/businesses/{businessId}/quotes/preview")
    suspend fun preview(
        @Path("businessId") businessId: String,
        @Body request: BusinessQuotePreviewRequest,
    ): BusinessQuotePreviewDto

    /** `POST api/businesses/{businessId}/quotes`: sends a quote, or a new one in an older one's place. `quotes.manage`. */
    @POST("api/businesses/{businessId}/quotes")
    suspend fun send(
        @Path("businessId") businessId: String,
        @Body request: SendBusinessQuoteRequest,
    ): SentBusinessQuoteDto

    /** `POST …/quotes/{quoteId}/withdraw`: takes a sent quote back, or cancels an accepted job. `quotes.manage`. */
    @POST("api/businesses/{businessId}/quotes/{quoteId}/withdraw")
    suspend fun withdraw(
        @Path("businessId") businessId: String,
        @Path("quoteId") quoteId: String,
        @Body request: WithdrawBusinessQuoteRequest,
    ): BusinessQuoteCardResponse

    /** `POST …/quotes/{quoteId}/visit` (backend/routes/quotes.js): books the job's visit at the time the business picks. */
    @POST("api/businesses/{businessId}/quotes/{quoteId}/visit")
    suspend fun bookVisit(
        @Path("businessId") businessId: String,
        @Path("quoteId") quoteId: String,
        @Body request: BookQuoteVisitRequest,
    ): BusinessQuoteCardResponse

    /** `POST api/quotes/{quoteId}/cancel` (backend/routes/quotes.js): the customer calls off a job whose visit was unscheduled. */
    @POST("api/quotes/{quoteId}/cancel")
    suspend fun cancelJob(
        @Path("quoteId") quoteId: String,
    ): BusinessQuoteCardResponse

    /** `POST …/quotes/{quoteId}/done`: the work is finished and nothing is left to pay. `quotes.manage`. */
    @POST("api/businesses/{businessId}/quotes/{quoteId}/done")
    suspend fun done(
        @Path("businessId") businessId: String,
        @Path("quoteId") quoteId: String,
    ): BusinessQuoteCardResponse

    /** `POST …/quotes/{quoteId}/bill/preview`: the final bill already filled in. `finance.manage`. */
    @POST("api/businesses/{businessId}/quotes/{quoteId}/bill/preview")
    suspend fun billPreview(
        @Path("businessId") businessId: String,
        @Path("quoteId") quoteId: String,
        @Body request: BusinessQuoteBillRequest,
    ): BusinessQuoteBillPreviewDto

    /** `POST …/quotes/{quoteId}/bill`: the final bill, as an invoice in the same chat. `finance.manage`. */
    @POST("api/businesses/{businessId}/quotes/{quoteId}/bill")
    suspend fun bill(
        @Path("businessId") businessId: String,
        @Path("quoteId") quoteId: String,
        @Body request: BusinessQuoteBillRequest,
    ): BusinessQuoteBillDto

    /** `POST api/businesses/{businessId}/inbox/start`: the chat with the business, with words ready for its box. */
    @POST("api/businesses/{businessId}/inbox/start")
    suspend fun ask(
        @Path("businessId") businessId: String,
        @Body request: AskForBusinessQuoteRequest,
    ): AskForBusinessQuoteDto
}
