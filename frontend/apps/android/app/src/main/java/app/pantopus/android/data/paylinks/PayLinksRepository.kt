package app.pantopus.android.data.paylinks

import app.pantopus.android.data.api.models.businesses.CheckoutSheetDto
import app.pantopus.android.data.api.models.businesses.CounterPageDto
import app.pantopus.android.data.api.models.businesses.CounterPayRequest
import app.pantopus.android.data.api.models.businesses.InvoicePayQuoteDto
import app.pantopus.android.data.api.models.businesses.PaidScreenDto
import app.pantopus.android.data.api.models.businesses.PayLinkPageDto
import app.pantopus.android.data.api.models.businesses.PayLinkTipRequest
import app.pantopus.android.data.api.net.NetworkResult
import app.pantopus.android.data.api.net.safeApiCall
import app.pantopus.android.data.api.services.PayLinksApi
import javax.inject.Inject
import javax.inject.Singleton

/** Wraps [PayLinksApi]: paying a business by link or at its counter. Nothing here logs what it reads or sends. */
@Singleton
open class PayLinksRepository
    @Inject
    constructor(
        private val api: PayLinksApi,
    ) {
        /** The business's counter, and whether it takes payments now. */
        open suspend fun counter(username: String): NetworkResult<CounterPageDto> = safeApiCall { api.counter(username) }

        /** The server's lines, total and tip choices for an amount typed at the counter. */
        open suspend fun quoteCounter(
            businessId: String,
            request: CounterPayRequest,
        ): NetworkResult<InvoicePayQuoteDto> = safeApiCall { api.quoteCounter(businessId, request).pay }

        open suspend fun payCounter(
            businessId: String,
            request: CounterPayRequest,
        ): NetworkResult<CheckoutSheetDto> = safeApiCall { api.payCounter(businessId, request) }

        /** The green screen, once Stripe says the counter payment went through. */
        open suspend fun confirmCounter(invoiceId: String): NetworkResult<PaidScreenDto> =
            safeApiCall { api.confirmCounter(invoiceId).let { it.paidScreen ?: PaidScreenDto() }.copy(invoiceId = invoiceId) }

        open suspend fun link(token: String): NetworkResult<PayLinkPageDto> = safeApiCall(surfaceNotFoundBody = true) { api.link(token) }

        open suspend fun quoteLink(
            token: String,
            request: PayLinkTipRequest,
        ): NetworkResult<InvoicePayQuoteDto> = safeApiCall { api.quoteLink(token, request).pay }

        open suspend fun payLink(
            token: String,
            request: PayLinkTipRequest,
        ): NetworkResult<CheckoutSheetDto> = safeApiCall { api.payLink(token, request) }

        open suspend fun confirmLink(token: String): NetworkResult<PaidScreenDto> = safeApiCall { api.confirmLink(token).paidScreen }
    }
