@file:Suppress("TooManyFunctions")

package app.pantopus.android.data.api.services

import app.pantopus.android.data.api.models.businesses.BusinessCustomerHistoryResponse
import app.pantopus.android.data.api.models.businesses.BusinessCustomerMetaRequest
import app.pantopus.android.data.api.models.businesses.BusinessCustomerMetaResponse
import app.pantopus.android.data.api.models.businesses.BusinessCustomersResponse
import app.pantopus.android.data.api.models.businesses.BusinessFeeQuestionRequest
import app.pantopus.android.data.api.models.businesses.BusinessMoneyHubDto
import app.pantopus.android.data.api.models.businesses.BusinessPaymentResponse
import app.pantopus.android.data.api.models.businesses.BusinessPaymentsResponse
import app.pantopus.android.data.api.models.businesses.BusinessRefundRequest
import app.pantopus.android.data.api.models.businesses.BusinessStatementDto
import app.pantopus.android.data.api.models.businesses.BusinessesThatKnowMeResponse
import app.pantopus.android.data.api.models.businesses.ClosedMonthDto
import app.pantopus.android.data.api.models.businesses.CounterQrDto
import app.pantopus.android.data.api.models.businesses.CounterQrTipsDto
import app.pantopus.android.data.api.models.businesses.CreatePayLinkRequest
import app.pantopus.android.data.api.models.businesses.CreatePayLinkResponse
import app.pantopus.android.data.api.models.businesses.HideFromBusinessResponse
import okhttp3.ResponseBody
import retrofit2.http.Body
import retrofit2.http.GET
import retrofit2.http.Headers
import retrofit2.http.PATCH
import retrofit2.http.POST
import retrofit2.http.Path
import retrofit2.http.Query

/**
 * Wave A, unified business money: `backend/routes/businessMoney.js` (mounted at `/api/businesses` before the business
 * profile router) and `backend/routes/myBusinesses.js` (`/api/users/me/businesses`). Named invoices, their list and
 * void stay in [BusinessFinanceApi]; the payer's routes in [BusinessInvoicesApi].
 *
 * Money reads carry `Cache-Control: no-store`: the shared OkHttp client keeps a disk cache, and a business's payments,
 * statement and customers must not outlive the screen.
 */
interface BusinessMoneyApi {
    /** `GET api/businesses/{businessId}/money` — route `backend/routes/businessMoney.js:682`. Any active team member. */
    @Headers("Cache-Control: no-store")
    @GET("api/businesses/{businessId}/money")
    suspend fun hub(
        @Path("businessId") businessId: String,
    ): BusinessMoneyHubDto

    /** `POST api/businesses/{businessId}/pay-links` — route `businessMoney.js:730`. finance.manage. */
    @POST("api/businesses/{businessId}/pay-links")
    suspend fun createPayLink(
        @Path("businessId") businessId: String,
        @Body request: CreatePayLinkRequest,
    ): CreatePayLinkResponse

    /** `GET api/businesses/{businessId}/counter-qr` — route `businessMoney.js:754`. finance.view. */
    @Headers("Cache-Control: no-store")
    @GET("api/businesses/{businessId}/counter-qr")
    suspend fun counterQr(
        @Path("businessId") businessId: String,
    ): CounterQrDto

    /** `PATCH api/businesses/{businessId}/counter-qr` — route `businessMoney.js:777`. finance.manage. */
    @PATCH("api/businesses/{businessId}/counter-qr")
    suspend fun setCounterQrTips(
        @Path("businessId") businessId: String,
        @Body request: CounterQrTipsDto,
    ): CounterQrDto

    /** `GET api/businesses/{businessId}/payments` — route `businessMoney.js:843`. Newest first; `before` pages. */
    @Headers("Cache-Control: no-store")
    @GET("api/businesses/{businessId}/payments")
    suspend fun payments(
        @Path("businessId") businessId: String,
        @Query("kind") kind: String? = null,
        @Query("before") before: String? = null,
        @Query("limit") limit: Int? = null,
    ): BusinessPaymentsResponse

    /** `GET api/businesses/{businessId}/payments/{paymentId}` — route `businessMoney.js:859`. */
    @Headers("Cache-Control: no-store")
    @GET("api/businesses/{businessId}/payments/{paymentId}")
    suspend fun payment(
        @Path("businessId") businessId: String,
        @Path("paymentId") paymentId: String,
    ): BusinessPaymentResponse

    /** `POST api/businesses/{businessId}/payments/{paymentId}/refund` — route `businessMoney.js:885`. Answers `{ refund, payment }`. */
    @POST("api/businesses/{businessId}/payments/{paymentId}/refund")
    suspend fun refund(
        @Path("businessId") businessId: String,
        @Path("paymentId") paymentId: String,
        @Body request: BusinessRefundRequest,
    ): BusinessPaymentResponse

    /**
     * `POST api/businesses/{businessId}/payments/{paymentId}/fee-question` — route `businessMoney.js:878`. "This was already
     * my customer"; answers `{ payment }`. A second press reads the first question.
     */
    @POST("api/businesses/{businessId}/payments/{paymentId}/fee-question")
    suspend fun askAboutFee(
        @Path("businessId") businessId: String,
        @Path("paymentId") paymentId: String,
        @Body request: BusinessFeeQuestionRequest,
    ): BusinessPaymentResponse

    /** `GET api/businesses/{businessId}/statement?month=YYYY-MM` — route `businessMoney.js:903`. 404 while off. */
    @Headers("Cache-Control: no-store")
    @GET("api/businesses/{businessId}/statement")
    suspend fun statement(
        @Path("businessId") businessId: String,
        @Query("month") month: String?,
    ): BusinessStatementDto

    /**
     * `GET api/businesses/{businessId}/statement/comparison?month=YYYY-MM` — route `backend/routes/businessMoney.js:881`.
     * finance.view; 404 while its switch is off. The first answer for a month is the only one it can have.
     */
    @Headers("Cache-Control: no-store")
    @GET("api/businesses/{businessId}/statement/comparison")
    suspend fun closedMonth(
        @Path("businessId") businessId: String,
        @Query("month") month: String,
    ): ClosedMonthDto

    /** `GET api/businesses/{businessId}/statement.csv?month=YYYY-MM` — route `businessMoney.js:921`. A text/csv attachment. */
    @Headers("Cache-Control: no-store")
    @GET("api/businesses/{businessId}/statement.csv")
    suspend fun statementCsv(
        @Path("businessId") businessId: String,
        @Query("month") month: String,
    ): ResponseBody

    /**
     * `GET api/businesses/{businessId}/customers` — route `businessMoney.js:880`. insights.view (Wave F: with
     * `business_insights_v2` or `business_statement` on). `tag` narrows to one of the business's own tags (Wave F).
     */
    @Headers("Cache-Control: no-store")
    @GET("api/businesses/{businessId}/customers")
    suspend fun customers(
        @Path("businessId") businessId: String,
        @Query("q") q: String? = null,
        @Query("filter") filter: String? = null,
        @Query("cursor") cursor: String? = null,
        @Query("limit") limit: Int? = null,
        @Query("tag") tag: String? = null,
    ): BusinessCustomersResponse

    /**
     * `PATCH api/businesses/{businessId}/customers/{userId}/meta` — Wave F private tags and service note (§4.2).
     * insights.view and (inbox.reply, or owner/admin); 404 once the person hid or a block exists.
     */
    @PATCH("api/businesses/{businessId}/customers/{userId}/meta")
    suspend fun updateCustomerMeta(
        @Path("businessId") businessId: String,
        @Path("userId") userId: String,
        @Body request: BusinessCustomerMetaRequest,
    ): BusinessCustomerMetaResponse

    /** `GET api/businesses/{businessId}/customers/{userId}/history` — route `businessMoney.js:894`. Amounts need finance.view. */
    @Headers("Cache-Control: no-store")
    @GET("api/businesses/{businessId}/customers/{userId}/history")
    suspend fun customerHistory(
        @Path("businessId") businessId: String,
        @Path("userId") userId: String,
    ): BusinessCustomerHistoryResponse

    // ─── The person's side ────────────────────────────────────────────

    /** `GET api/users/me/businesses` — route `backend/routes/myBusinesses.js:17`. 404 while the switch is off. */
    @Headers("Cache-Control: no-store")
    @GET("api/users/me/businesses")
    suspend fun businessesThatKnowMe(): BusinessesThatKnowMeResponse

    /** `POST api/users/me/businesses/{businessUserId}/hide` — route `myBusinesses.js:28`. Idempotent. */
    @POST("api/users/me/businesses/{businessUserId}/hide")
    suspend fun hideFromBusiness(
        @Path("businessUserId") businessUserId: String,
    ): HideFromBusinessResponse
}
