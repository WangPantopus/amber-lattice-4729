package app.pantopus.android.data.api.services

import app.pantopus.android.data.api.models.businesses.BusinessInvoiceResponse
import app.pantopus.android.data.api.models.businesses.CheckoutSheetDto
import app.pantopus.android.data.api.models.businesses.CounterPageDto
import app.pantopus.android.data.api.models.businesses.CounterPayRequest
import app.pantopus.android.data.api.models.businesses.InvoiceQuoteResponse
import app.pantopus.android.data.api.models.businesses.PayLinkPageDto
import app.pantopus.android.data.api.models.businesses.PayLinkPaidResponse
import app.pantopus.android.data.api.models.businesses.PayLinkTipRequest
import retrofit2.http.Body
import retrofit2.http.GET
import retrofit2.http.Headers
import retrofit2.http.POST
import retrofit2.http.Path

/**
 * Paying a business by link or at its counter: `backend/routes/payLinks.js` (mounted at `/api/pay-links`) and the
 * counter's payments in `backend/routes/businessMoney.js`. Nothing here is kept on the phone (`no-store`): a payment
 * page is as it is now. Every amount is the server's.
 */
interface PayLinksApi {
    /** `GET /api/pay-links/b/:username`: the business's counter. 404 when there is no such business. */
    @Headers("Cache-Control: no-store")
    @GET("api/pay-links/b/{username}")
    suspend fun counter(
        @Path("username") username: String,
    ): CounterPageDto

    /** `POST /api/businesses/:id/counter-pay/quote`: the lines and tip choices for an amount; nothing saved. */
    @POST("api/businesses/{businessId}/counter-pay/quote")
    suspend fun quoteCounter(
        @Path("businessId") businessId: String,
        @Body request: CounterPayRequest,
    ): InvoiceQuoteResponse

    /** `POST /api/businesses/:id/counter-pay`: this person's own invoice for the amount, and its payment sheet. */
    @POST("api/businesses/{businessId}/counter-pay")
    suspend fun payCounter(
        @Path("businessId") businessId: String,
        @Body request: CounterPayRequest,
    ): CheckoutSheetDto

    /** `POST /api/businesses/invoices/:id/confirm`: a counter payment is paid once Stripe says so; answers its green screen. */
    @POST("api/businesses/invoices/{invoiceId}/confirm")
    suspend fun confirmCounter(
        @Path("invoiceId") invoiceId: String,
    ): BusinessInvoiceResponse

    /** `GET /api/pay-links/:token`: what a link asks for, or its green screen once this person has paid it. */
    @Headers("Cache-Control: no-store")
    @GET("api/pay-links/{token}")
    suspend fun link(
        @Path("token") token: String,
    ): PayLinkPageDto

    @POST("api/pay-links/{token}/quote")
    suspend fun quoteLink(
        @Path("token") token: String,
        @Body request: PayLinkTipRequest,
    ): InvoiceQuoteResponse

    /** `POST /api/pay-links/:token/pay`: holds the link for this person and answers its payment sheet. */
    @POST("api/pay-links/{token}/pay")
    suspend fun payLink(
        @Path("token") token: String,
        @Body request: PayLinkTipRequest,
    ): CheckoutSheetDto

    @POST("api/pay-links/{token}/confirm")
    suspend fun confirmLink(
        @Path("token") token: String,
    ): PayLinkPaidResponse
}
