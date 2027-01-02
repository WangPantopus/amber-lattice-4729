package app.pantopus.android.data.businesses

import app.pantopus.android.data.api.models.businessquotes.AcceptBusinessQuoteRequest
import app.pantopus.android.data.api.models.businessquotes.AcceptedBusinessQuoteDto
import app.pantopus.android.data.api.models.businessquotes.AskForBusinessQuoteDto
import app.pantopus.android.data.api.models.businessquotes.AskForBusinessQuoteRequest
import app.pantopus.android.data.api.models.businessquotes.BookQuoteVisitRequest
import app.pantopus.android.data.api.models.businessquotes.BusinessQuoteBillDto
import app.pantopus.android.data.api.models.businessquotes.BusinessQuoteBillPreviewDto
import app.pantopus.android.data.api.models.businessquotes.BusinessQuoteBillRequest
import app.pantopus.android.data.api.models.businessquotes.BusinessQuoteCardDto
import app.pantopus.android.data.api.models.businessquotes.BusinessQuoteCards
import app.pantopus.android.data.api.models.businessquotes.BusinessQuoteDetailDto
import app.pantopus.android.data.api.models.businessquotes.BusinessQuotePreviewDto
import app.pantopus.android.data.api.models.businessquotes.BusinessQuotePreviewRequest
import app.pantopus.android.data.api.models.businessquotes.BusinessQuotesPageDto
import app.pantopus.android.data.api.models.businessquotes.DeclineBusinessQuoteRequest
import app.pantopus.android.data.api.models.businessquotes.MyBusinessQuotesPageDto
import app.pantopus.android.data.api.models.businessquotes.SendBusinessQuoteRequest
import app.pantopus.android.data.api.models.businessquotes.SentBusinessQuoteDto
import app.pantopus.android.data.api.models.businessquotes.WithdrawBusinessQuoteRequest
import app.pantopus.android.data.api.net.NetworkError
import app.pantopus.android.data.api.net.NetworkResult
import app.pantopus.android.data.api.net.safeApiCall
import app.pantopus.android.data.api.services.BusinessQuotesApi
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.flow.SharedFlow
import kotlinx.coroutines.flow.asSharedFlow
import org.json.JSONObject
import javax.inject.Inject
import javax.inject.Singleton

/**
 * Wraps [BusinessQuotesApi] (Wave C) in the [NetworkResult] taxonomy. Every quote the server answers, whatever asked for
 * it, goes out on [cards], so an open chat's card follows the sheet or the button that changed it. Nothing is kept here.
 */
@Singleton
open class BusinessQuotesRepository
    @Inject
    constructor(
        private val api: BusinessQuotesApi,
    ) {
        private val _cards = MutableSharedFlow<BusinessQuoteCardDto>(extraBufferCapacity = CARD_BUFFER)

        /** Each quote as the server last answered it. */
        val cards: SharedFlow<BusinessQuoteCardDto> = _cards.asSharedFlow()

        /** A page of the business's quotes; [status] null is all of them. */
        open suspend fun list(
            businessId: String,
            status: String?,
            cursor: String?,
        ): NetworkResult<BusinessQuotesPageDto> = safeApiCall { api.list(businessId, status, cursor) }

        /** A page of the signed-in customer's own open quotes, newest first. */
        open suspend fun mineOpen(cursor: String?): NetworkResult<MyBusinessQuotesPageDto> =
            safeApiCall { api.mine("open", cursor, MINE_LIMIT) }

        open suspend fun quote(quoteId: String): NetworkResult<BusinessQuoteDetailDto> =
            safeApiCall { api.quote(quoteId) }.sharing { it.card }

        /** A refusal about a quote carries it as it is now, and shares that one. */
        open suspend fun accept(
            quoteId: String,
            expectedTotalCents: Int?,
        ): NetworkResult<AcceptedBusinessQuoteDto> =
            safeApiCall { api.accept(quoteId, AcceptBusinessQuoteRequest(expectedTotalCents)) }.sharing { it.card }

        open suspend fun decline(
            quoteId: String,
            reason: String?,
        ): NetworkResult<BusinessQuoteCardDto> =
            safeApiCall { api.decline(quoteId, DeclineBusinessQuoteRequest(reason)).card }.sharing { it }

        open suspend fun preview(
            businessId: String,
            request: BusinessQuotePreviewRequest,
        ): NetworkResult<BusinessQuotePreviewDto> = safeApiCall { api.preview(businessId, request) }

        open suspend fun send(
            businessId: String,
            request: SendBusinessQuoteRequest,
        ): NetworkResult<SentBusinessQuoteDto> = safeApiCall { api.send(businessId, request) }.sharing { it.card }

        /** [expectedState] is the state on the card the person tapped. */
        open suspend fun withdraw(
            businessId: String,
            quoteId: String,
            expectedState: String?,
        ): NetworkResult<BusinessQuoteCardDto> =
            safeApiCall { api.withdraw(businessId, quoteId, WithdrawBusinessQuoteRequest(expectedState)).card }.sharing { it }

        open suspend fun done(
            businessId: String,
            quoteId: String,
        ): NetworkResult<BusinessQuoteCardDto> = safeApiCall { api.done(businessId, quoteId).card }.sharing { it }

        /** The same [clientRequestId] again answers the same visit. */
        open suspend fun bookVisit(
            businessId: String,
            quoteId: String,
            startAt: String,
            clientRequestId: String,
        ): NetworkResult<BusinessQuoteCardDto> =
            safeApiCall { api.bookVisit(businessId, quoteId, BookQuoteVisitRequest(startAt, clientRequestId)).card }.sharing { it }

        open suspend fun cancelJob(quoteId: String): NetworkResult<BusinessQuoteCardDto> =
            safeApiCall { api.cancelJob(quoteId).card }.sharing { it }

        open suspend fun billPreview(
            businessId: String,
            quoteId: String,
            request: BusinessQuoteBillRequest,
        ): NetworkResult<BusinessQuoteBillPreviewDto> = safeApiCall { api.billPreview(businessId, quoteId, request) }

        open suspend fun bill(
            businessId: String,
            quoteId: String,
            request: BusinessQuoteBillRequest,
        ): NetworkResult<BusinessQuoteBillDto> = safeApiCall { api.bill(businessId, quoteId, request) }.sharing { it.card }

        /** "Ask for a quote": the chat with the business, and the words for its message box. */
        open suspend fun ask(
            businessId: String,
            subject: String?,
            catalogItemId: String?,
            /** Wave F: where the person opened it from (allowlisted server-side). */
            source: String? = null,
        ): NetworkResult<AskForBusinessQuoteDto> =
            safeApiCall {
                api.ask(businessId, AskForBusinessQuoteRequest(subject = subject, catalogItemId = catalogItemId, source = source))
            }

        private fun <T> NetworkResult<T>.sharing(card: (T) -> BusinessQuoteCardDto): NetworkResult<T> {
            val answered =
                when (this) {
                    is NetworkResult.Success -> card(data)
                    is NetworkResult.Failure -> BusinessQuoteCards.parseJson(error.bodyObject("card"))
                }
            answered?.takeIf { it.id.isNotBlank() }?.let { _cards.tryEmit(it) }
            return this
        }

        private companion object {
            const val CARD_BUFFER = 32
            const val MINE_LIMIT = 50
        }
    }

/** What "Contact Pantopus support" in a refusal opens (`support_url`, a `mailto:` link); null when it doesn't say that. */
fun NetworkError.supportUrl(): String? {
    val body =
        when (this) {
            is NetworkError.ClientError -> body
            is NetworkError.Server -> body
            else -> null
        } ?: return null
    return runCatching { JSONObject(body).optString("support_url") }.getOrNull()?.takeIf { it.isNotBlank() }
}

/** A refusal's machine code (`refund_pending`, `VISIT_TAKEN`…); null without one. */
fun NetworkError.refusalCode(): String? {
    val body =
        when (this) {
            is NetworkError.ClientError -> body
            is NetworkError.Server -> body
            else -> null
        } ?: return null
    return runCatching { JSONObject(body).optString("code") }.getOrNull()?.takeIf { it.isNotBlank() }
}

/** The field a quote's refusal names (422 `VALIDATION` with `field`, e.g. `catalog_item_id`); null without one. */
fun NetworkError.refusedField(): String? {
    val body = (this as? NetworkError.ClientError)?.body ?: return null
    return runCatching { JSONObject(body).optString("field") }.getOrNull()?.takeIf { it.isNotBlank() }
}
