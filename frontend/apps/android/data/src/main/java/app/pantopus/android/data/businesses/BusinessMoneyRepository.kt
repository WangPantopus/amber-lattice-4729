package app.pantopus.android.data.businesses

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
import app.pantopus.android.data.api.net.NetworkError
import app.pantopus.android.data.api.net.NetworkResult
import app.pantopus.android.data.api.net.safeApiCall
import app.pantopus.android.data.api.services.BusinessMoneyApi
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import org.json.JSONObject
import javax.inject.Inject
import javax.inject.Singleton

/**
 * Wraps [BusinessMoneyApi] in the [NetworkResult] taxonomy: a business's Money hub (switches, pay-links, the counter
 * QR, payments and refunds, the statement, people you know) and the person's "Businesses that know me". Open so
 * view-model tests can stub it. Nothing here logs what it reads or sends.
 */
@Singleton
open class BusinessMoneyRepository
    @Inject
    constructor(
        private val api: BusinessMoneyApi,
    ) {
        /** `GET /{id}/money` — permissions, switches, payouts readiness and the counter QR's link. */
        open suspend fun hub(businessId: String): NetworkResult<BusinessMoneyHubDto> = safeApiCall { api.hub(businessId) }

        /** `POST /{id}/pay-links`. */
        open suspend fun createPayLink(
            businessId: String,
            request: CreatePayLinkRequest,
        ): NetworkResult<CreatePayLinkResponse> = safeApiCall { api.createPayLink(businessId, request) }

        /** `GET /{id}/counter-qr`. */
        open suspend fun counterQr(businessId: String): NetworkResult<CounterQrDto> = safeApiCall { api.counterQr(businessId) }

        /** `PATCH /{id}/counter-qr { tips_on }`. */
        open suspend fun setCounterQrTips(
            businessId: String,
            tipsOn: Boolean,
        ): NetworkResult<CounterQrDto> = safeApiCall { api.setCounterQrTips(businessId, CounterQrTipsDto(tipsOn)) }

        /** `GET /{id}/payments` — newest first. */
        open suspend fun payments(
            businessId: String,
            limit: Int,
            before: String? = null,
        ): NetworkResult<BusinessPaymentsResponse> = safeApiCall { api.payments(businessId, before = before, limit = limit) }

        /** `GET /{id}/payments/{paymentId}` — the lines, payout and what can be refunded now. */
        open suspend fun payment(
            businessId: String,
            paymentId: String,
        ): NetworkResult<BusinessPaymentResponse> = safeApiCall { api.payment(businessId, paymentId) }

        /** `POST /{id}/payments/{paymentId}/refund` — answers the payment as it is after the refund. */
        open suspend fun refund(
            businessId: String,
            paymentId: String,
            request: BusinessRefundRequest,
        ): NetworkResult<BusinessPaymentResponse> = safeApiCall { api.refund(businessId, paymentId, request) }

        /** `POST /{id}/payments/{paymentId}/fee-question` — answers the payment with the question on it. */
        open suspend fun askAboutFee(
            businessId: String,
            paymentId: String,
            request: BusinessFeeQuestionRequest,
        ): NetworkResult<BusinessPaymentResponse> = safeApiCall { api.askAboutFee(businessId, paymentId, request) }

        /** `GET /{id}/statement?month=` — null month is the current one. */
        open suspend fun statement(
            businessId: String,
            month: String?,
        ): NetworkResult<BusinessStatementDto> = safeApiCall { api.statement(businessId, month) }

        /** `GET /{id}/statement/comparison?month=` — a month that is over, by product and location. */
        open suspend fun closedMonth(
            businessId: String,
            month: String,
        ): NetworkResult<ClosedMonthDto> = safeApiCall { api.closedMonth(businessId, month) }

        /** `GET /{id}/statement.csv?month=` — the spreadsheet's text, read off the main thread. */
        open suspend fun statementCsv(
            businessId: String,
            month: String,
        ): NetworkResult<String> =
            safeApiCall {
                val body = api.statementCsv(businessId, month)
                withContext(Dispatchers.IO) { body.use { it.string() } }
            }

        /** `GET /{id}/customers`; [tag] narrows to one of the business's own tags (Wave F). */
        open suspend fun customers(
            businessId: String,
            query: String?,
            filter: String,
            cursor: String?,
            limit: Int,
            tag: String? = null,
        ): NetworkResult<BusinessCustomersResponse> =
            safeApiCall {
                api.customers(businessId, q = query?.ifBlank { null }, filter = filter, cursor = cursor, limit = limit, tag = tag)
            }

        /** `PATCH /{id}/customers/{userId}/meta` (Wave F) — the team's private tags and service note. Logs nothing. */
        open suspend fun updateCustomerMeta(
            businessId: String,
            userId: String,
            request: BusinessCustomerMetaRequest,
        ): NetworkResult<BusinessCustomerMetaResponse> = safeApiCall { api.updateCustomerMeta(businessId, userId, request) }

        /** `GET /{id}/customers/{userId}/history`. */
        open suspend fun customerHistory(
            businessId: String,
            userId: String,
        ): NetworkResult<BusinessCustomerHistoryResponse> = safeApiCall { api.customerHistory(businessId, userId) }

        /** `GET /api/users/me/businesses` — [NetworkError.NotFound] while the switch is off. */
        open suspend fun businessesThatKnowMe(): NetworkResult<BusinessesThatKnowMeResponse> = safeApiCall { api.businessesThatKnowMe() }

        /** `POST /api/users/me/businesses/{businessUserId}/hide`. */
        open suspend fun hideFromBusiness(businessUserId: String): NetworkResult<HideFromBusinessResponse> =
            safeApiCall { api.hideFromBusiness(businessUserId) }
    }

/** The `{ error }` sentence the money routes answer with, safe to show, or [fallback]. */
fun NetworkError.moneyMessage(fallback: String): String {
    val body =
        when (this) {
            is NetworkError.ClientError -> body
            is NetworkError.Server -> body
            is NetworkError.Forbidden -> body
            else -> null
        }
    val said = body?.let { runCatching { JSONObject(it).optString("error") }.getOrNull() }?.trim()
    return said?.takeIf { it.isNotEmpty() && !NetworkError.ClientError.isMachineCode(it) } ?: message.ifBlank { fallback }
}

/**
 * The server's sentence when it refused to confirm a payment the card sheet completed
 * (`POST api/businesses/invoices/{id}/confirm`): nothing was taken, because a total for money between people would
 * be passed, the request was cancelled, or its mail coupon was used elsewhere meanwhile. Null for anything else: "not
 * complete yet", a server fault, too many tries (a 429 with no such code) and no answer at all are not refusals, and
 * Stripe's event finishes those.
 */
fun NetworkError.confirmRefusal(): String? {
    val refused = this as? NetworkError.ClientError ?: return null
    val said = refused.body?.let { runCatching { JSONObject(it).optString("code") }.getOrNull() }.orEmpty()
    if (said !in CONFIRM_REFUSAL_CODES) return null
    return moneyMessage("This payment didn't go through. Your card was not charged.")
}

private const val HTTP_TOO_MANY_REQUESTS = 429
private val CONFIRM_REFUSAL_CODES =
    setOf(
        "PAYER_DAY_LIMIT",
        "PAYER_MONTH_LIMIT",
        "PAYEE_LIMIT",
        "PAYMENT_REFUSED",
        "INVOICE_VOID",
        COUPON_NO_LONGER_AVAILABLE,
    )

/** The payment's mail coupon was used on another purchase meanwhile: nothing was taken. */
const val COUPON_NO_LONGER_AVAILABLE = "COUPON_NO_LONGER_AVAILABLE"

/**
 * Nothing was decided: no answer at all, a server fault, a session that ended, or too many tries. Asking again may go
 * through, where a refusal (any other 4xx) stands.
 */
val NetworkError.mayPassLater: Boolean
    get() =
        when (this) {
            is NetworkError.Transport, is NetworkError.Decoding, is NetworkError.Server -> true
            NetworkError.RetriesExhausted, NetworkError.Unauthorized -> true
            is NetworkError.ClientError -> code == HTTP_TOO_MANY_REQUESTS
            else -> false
        }

/** The JSON object [key] of a refusal's body (a 409 `QUOTE_CHANGED` carries `quote`), as text for a decoder. */
fun NetworkError.bodyObject(key: String): String? {
    val body =
        when (this) {
            is NetworkError.ClientError -> body
            is NetworkError.Server -> body
            else -> null
        } ?: return null
    return runCatching { JSONObject(body).optJSONObject(key)?.toString() }.getOrNull()
}
