package app.pantopus.android.data.money

import app.pantopus.android.data.api.models.money.AdultConfirmDto
import app.pantopus.android.data.api.models.money.BusinessInvoiceQuoteRequest
import app.pantopus.android.data.api.models.money.MoneyCardDto
import app.pantopus.android.data.api.models.money.MoneyPeopleDto
import app.pantopus.android.data.api.models.money.PersonMoneyRequest
import app.pantopus.android.data.api.models.money.PersonPayDto
import app.pantopus.android.data.api.models.money.PersonRefundRequest
import app.pantopus.android.data.api.models.money.PersonRequestCreatedDto
import app.pantopus.android.data.api.models.money.PersonRequestQuoteRequest
import app.pantopus.android.data.api.models.money.SenderQuoteDto
import app.pantopus.android.data.api.net.NetworkResult
import app.pantopus.android.data.api.net.safeApiCall
import app.pantopus.android.data.api.services.MoneyApi
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import javax.inject.Inject
import javax.inject.Singleton

/**
 * Wraps [MoneyApi] (the money loop, December 3) in the [NetworkResult] taxonomy, and keeps the side menu's "To pay"
 * number, which any screen that changes it (a payment, a decline) asks to be read again. Open so view-model tests can
 * stub it. Nothing here logs what it reads or sends.
 */
@Singleton
open class MoneyRepository
    @Inject
    constructor(
        private val api: MoneyApi,
    ) {
        private val _toPayCount = MutableStateFlow(0)

        /** How many invoices and requests the signed-in person owes now; 0 until read, and after a failed read. */
        val toPayCount: StateFlow<Int> = _toPayCount.asStateFlow()

        /** Reads `GET /api/money/to-pay` again. A failed read keeps the last number. */
        open suspend fun refreshToPayCount() {
            when (val result = safeApiCall { api.toPayCount() }) {
                is NetworkResult.Success -> _toPayCount.value = result.data.count.coerceAtLeast(0)
                is NetworkResult.Failure -> Unit
            }
        }

        /** Signing out: the next person starts from nothing. */
        fun clearToPayCount() {
            _toPayCount.value = 0
        }

        open suspend fun card(invoiceId: String): NetworkResult<MoneyCardDto> = safeApiCall { api.card(invoiceId).card }

        open suspend fun quoteBusinessInvoice(
            businessId: String,
            request: BusinessInvoiceQuoteRequest,
        ): NetworkResult<SenderQuoteDto> = safeApiCall { api.quoteBusinessInvoice(businessId, request).quote }

        open suspend fun quotePersonRequest(amountCents: Int): NetworkResult<SenderQuoteDto> =
            safeApiCall { api.quotePersonRequest(PersonRequestQuoteRequest(amountCents)).quote }

        open suspend fun people(userId: String): NetworkResult<MoneyPeopleDto> = safeApiCall { api.people(userId) }

        open suspend fun createRequest(request: PersonMoneyRequest): NetworkResult<PersonRequestCreatedDto> =
            safeApiCall { api.createRequest(request) }

        open suspend fun pay(request: PersonMoneyRequest): NetworkResult<PersonPayDto> = safeApiCall { api.pay(request) }

        open suspend fun decline(invoiceId: String): NetworkResult<MoneyCardDto> = safeApiCall { api.decline(invoiceId).card }

        open suspend fun cancel(invoiceId: String): NetworkResult<MoneyCardDto> = safeApiCall { api.cancel(invoiceId).card }

        open suspend fun refund(
            invoiceId: String,
            clientRequestId: String,
        ): NetworkResult<MoneyCardDto> = safeApiCall { api.refund(invoiceId, PersonRefundRequest(clientRequestId)).card }

        open suspend fun adultConfirm(): NetworkResult<AdultConfirmDto> = safeApiCall { api.adultConfirm() }
    }
