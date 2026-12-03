package app.pantopus.android.data.businesses

import app.pantopus.android.data.api.models.businesses.BusinessCustomerHistoryResponse
import app.pantopus.android.data.api.models.businesses.BusinessCustomersResponse
import app.pantopus.android.data.api.models.businesses.BusinessMoneyHubDto
import app.pantopus.android.data.api.models.businesses.BusinessPaymentResponse
import app.pantopus.android.data.api.models.businesses.BusinessPaymentsResponse
import app.pantopus.android.data.api.models.businesses.BusinessRefundRequest
import app.pantopus.android.data.api.models.businesses.BusinessStatementDto
import app.pantopus.android.data.api.models.businesses.BusinessesThatKnowMeResponse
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
        ): NetworkResult<CounterQrTipsDto> = safeApiCall { api.setCounterQrTips(businessId, CounterQrTipsDto(tipsOn)) }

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

        /** `GET /{id}/statement?month=` — null month is the current one. */
        open suspend fun statement(
            businessId: String,
            month: String?,
        ): NetworkResult<BusinessStatementDto> = safeApiCall { api.statement(businessId, month) }

        /** `GET /{id}/statement.csv?month=` — the spreadsheet's text, read off the main thread. */
        open suspend fun statementCsv(
            businessId: String,
            month: String,
        ): NetworkResult<String> =
            safeApiCall {
                val body = api.statementCsv(businessId, month)
                withContext(Dispatchers.IO) { body.use { it.string() } }
            }

        /** `GET /{id}/customers`. */
        open suspend fun customers(
            businessId: String,
            query: String?,
            filter: String,
            cursor: String?,
            limit: Int,
        ): NetworkResult<BusinessCustomersResponse> =
            safeApiCall { api.customers(businessId, q = query?.ifBlank { null }, filter = filter, cursor = cursor, limit = limit) }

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
