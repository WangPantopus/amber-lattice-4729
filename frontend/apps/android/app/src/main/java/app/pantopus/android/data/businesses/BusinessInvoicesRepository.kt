package app.pantopus.android.data.businesses

import app.pantopus.android.data.api.models.businesses.BusinessInvoiceResponse
import app.pantopus.android.data.api.models.businesses.BusinessInvoicesResponse
import app.pantopus.android.data.api.models.businesses.InvoicePayQuoteDto
import app.pantopus.android.data.api.models.businesses.InvoiceQuoteRequest
import app.pantopus.android.data.api.models.businesses.InvoiceQuoteResponse
import app.pantopus.android.data.api.models.businesses.PayInvoiceRequest
import app.pantopus.android.data.api.models.businesses.PayInvoiceResponse
import app.pantopus.android.data.api.net.NetworkError
import app.pantopus.android.data.api.net.NetworkResult
import app.pantopus.android.data.api.net.safeApiCall
import app.pantopus.android.data.api.services.BusinessInvoicesApi
import app.pantopus.android.data.moments.serverCode
import com.squareup.moshi.Moshi
import javax.inject.Inject
import javax.inject.Singleton

/**
 * Wraps the recipient-side [BusinessInvoicesApi] in the [NetworkResult]
 * taxonomy. Mirrors iOS `BusinessInvoicesEndpoints`.
 */
@Singleton
class BusinessInvoicesRepository
    @Inject
    constructor(
        private val api: BusinessInvoicesApi,
        private val moshi: Moshi,
    ) {
        /** The fresh quote a 409 `QUOTE_CHANGED` from [payInvoice] carries, or null for any other refusal. */
        fun changedQuote(error: NetworkError): InvoicePayQuoteDto? {
            if (error.serverCode != QUOTE_CHANGED) return null
            val json = error.bodyObject("quote") ?: return null
            return runCatching { moshi.adapter(InvoicePayQuoteDto::class.java).fromJson(json) }.getOrNull()
        }

        /** `GET api/businesses/invoices/{invoiceId}`. */
        suspend fun invoice(invoiceId: String): NetworkResult<BusinessInvoiceResponse> = safeApiCall { api.receivedInvoice(invoiceId) }

        /** `GET api/businesses/invoices/received`. */
        suspend fun receivedInvoices(
            page: Int = 1,
            pageSize: Int = 20,
            state: String? = null,
        ): NetworkResult<BusinessInvoicesResponse> = safeApiCall { api.receivedInvoices(page, pageSize, state) }

        /**
         * `POST api/businesses/invoices/{invoiceId}/pay` — PaymentIntent client secret. Without [tipCents] the body is
         * empty, exactly as before tips; with it the server checks [expectedTotalCents] against its own quote.
         */
        suspend fun payInvoice(
            invoiceId: String,
            tipCents: Int? = null,
            expectedTotalCents: Int? = null,
            /** A clipped mail coupon to take off the payment (Wave E). */
            offerRedemptionId: String? = null,
        ): NetworkResult<PayInvoiceResponse> =
            safeApiCall {
                api.payInvoice(
                    invoiceId,
                    PayInvoiceRequest(tipCents = tipCents, expectedTotalCents = expectedTotalCents, offerRedemptionId = offerRedemptionId),
                )
            }

        /** `POST api/businesses/invoices/{invoiceId}/quote` — the server's lines and total for a custom tip. */
        suspend fun quoteInvoice(
            invoiceId: String,
            tipCents: Int,
            offerRedemptionId: String? = null,
        ): NetworkResult<InvoiceQuoteResponse> =
            safeApiCall { api.quoteInvoice(invoiceId, InvoiceQuoteRequest(tipCents, offerRedemptionId)) }

        /** `POST api/businesses/invoices/{invoiceId}/confirm` — mark it paid. */
        suspend fun confirmInvoicePayment(invoiceId: String): NetworkResult<BusinessInvoiceResponse> =
            safeApiCall { api.confirmInvoicePayment(invoiceId) }

        private companion object {
            const val QUOTE_CHANGED = "QUOTE_CHANGED"
        }
    }
