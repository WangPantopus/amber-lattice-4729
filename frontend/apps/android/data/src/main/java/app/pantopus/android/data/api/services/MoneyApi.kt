@file:Suppress("TooManyFunctions")

package app.pantopus.android.data.api.services

import app.pantopus.android.data.api.models.money.AdultConfirmDto
import app.pantopus.android.data.api.models.money.BusinessInvoiceQuoteRequest
import app.pantopus.android.data.api.models.money.MoneyCardResponse
import app.pantopus.android.data.api.models.money.MoneyPeopleDto
import app.pantopus.android.data.api.models.money.MoneyToPayCountDto
import app.pantopus.android.data.api.models.money.PersonMoneyRequest
import app.pantopus.android.data.api.models.money.PersonPayDto
import app.pantopus.android.data.api.models.money.PersonRefundRequest
import app.pantopus.android.data.api.models.money.PersonRequestCreatedDto
import app.pantopus.android.data.api.models.money.PersonRequestQuoteRequest
import app.pantopus.android.data.api.models.money.SenderQuoteResponse
import retrofit2.http.Body
import retrofit2.http.GET
import retrofit2.http.Headers
import retrofit2.http.POST
import retrofit2.http.Path

/**
 * The money loop (December 3, 2026): `backend/routes/money.js` (mounted at `/api/money`) and the business invoice
 * quote in `backend/routes/businessMoney.js`. Shapes from the build's CONTRACT. Money reads carry
 * `Cache-Control: no-store` so the shared disk cache never shows an old state.
 */
interface MoneyApi {
    /** `GET api/money/cards/{invoiceId}`: a card for either party, read live. 404 otherwise. */
    @Headers("Cache-Control: no-store")
    @GET("api/money/cards/{invoiceId}")
    suspend fun card(
        @Path("invoiceId") invoiceId: String,
    ): MoneyCardResponse

    /** `GET api/money/to-pay`: how many invoices and requests the signed-in person owes now. */
    @Headers("Cache-Control: no-store")
    @GET("api/money/to-pay")
    suspend fun toPayCount(): MoneyToPayCountDto

    /** `POST api/businesses/{businessId}/invoices/quote`: the sender's fee lines for a draft invoice. finance.manage. */
    @POST("api/businesses/{businessId}/invoices/quote")
    suspend fun quoteBusinessInvoice(
        @Path("businessId") businessId: String,
        @Body request: BusinessInvoiceQuoteRequest,
    ): SenderQuoteResponse

    /** `POST api/money/requests/quote`: the fee lines for a person's request. */
    @POST("api/money/requests/quote")
    suspend fun quotePersonRequest(
        @Body request: PersonRequestQuoteRequest,
    ): SenderQuoteResponse

    /** `GET api/money/people/{userId}`: whether this one-to-one chat may offer Request money and Pay. */
    @Headers("Cache-Control: no-store")
    @GET("api/money/people/{userId}")
    suspend fun people(
        @Path("userId") userId: String,
    ): MoneyPeopleDto

    /** `POST api/money/requests`: I ask you. A retry with the same `client_request_id` answers the same request. */
    @POST("api/money/requests")
    suspend fun createRequest(
        @Body request: PersonMoneyRequest,
    ): PersonRequestCreatedDto

    /** `POST api/money/pay`: I pay you; answers the card sheet's payment, confirmed by the invoice's `confirm`. */
    @POST("api/money/pay")
    suspend fun pay(
        @Body request: PersonMoneyRequest,
    ): PersonPayDto

    /** `POST api/money/requests/{invoiceId}/decline`: the payer turns a person's request down. */
    @POST("api/money/requests/{invoiceId}/decline")
    suspend fun decline(
        @Path("invoiceId") invoiceId: String,
    ): MoneyCardResponse

    /** `POST api/money/requests/{invoiceId}/cancel`: the asker takes an unpaid request back. */
    @POST("api/money/requests/{invoiceId}/cancel")
    suspend fun cancel(
        @Path("invoiceId") invoiceId: String,
    ): MoneyCardResponse

    /** `POST api/money/requests/{invoiceId}/refund`: the person who was paid gives it all back, until the payout. */
    @POST("api/money/requests/{invoiceId}/refund")
    suspend fun refund(
        @Path("invoiceId") invoiceId: String,
        @Body request: PersonRefundRequest,
    ): MoneyCardResponse

    /** `POST api/money/adult-confirm`: "I'm 18 or older", asked once before money between people. */
    @POST("api/money/adult-confirm")
    suspend fun adultConfirm(): AdultConfirmDto
}
