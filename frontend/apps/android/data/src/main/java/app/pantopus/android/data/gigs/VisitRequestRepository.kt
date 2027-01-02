package app.pantopus.android.data.gigs

import app.pantopus.android.data.api.models.gigs.BookAgainPageDto
import app.pantopus.android.data.api.models.gigs.VisitAnswerBody
import app.pantopus.android.data.api.models.gigs.VisitAskBody
import app.pantopus.android.data.api.models.gigs.VisitRequestDto
import app.pantopus.android.data.api.models.gigs.VisitRequestListDto
import app.pantopus.android.data.api.models.gigs.VisitRequestReplyDto
import app.pantopus.android.data.api.net.NetworkError
import app.pantopus.android.data.api.net.NetworkResult
import app.pantopus.android.data.api.net.safeApiCall
import app.pantopus.android.data.api.services.VisitRequestApi
import app.pantopus.android.data.moments.serverCode
import com.squareup.moshi.Moshi
import org.json.JSONObject
import javax.inject.Inject
import javax.inject.Singleton

/** What became of a request or an answer that was sent. */
sealed interface VisitWent {
    data class Done(val request: VisitRequestDto) : VisitWent

    /** One from this task waits already. */
    data class Waiting(val id: String) : VisitWent

    /**
     * It didn't go, or nobody knows whether it did; whatever is sent again arrives only once. [words] is the server's own
     * sentence where it wrote one, [request] the request as it stands now.
     */
    data class Refused(
        val words: String?,
        val code: String?,
        val request: VisitRequestDto? = null,
        val isGone: Boolean = false,
        val isOffline: Boolean = false,
    ) : VisitWent
}

/** One new visit asked of a helper in private. Nothing is kept on the phone. */
@Singleton
open class VisitRequestRepository
    @Inject
    constructor(
        private val api: VisitRequestApi,
        private val adultAsk: GigAdultAsk,
        private val moshi: Moshi,
    ) {
        open suspend fun page(
            gigId: String,
            price: Double? = null,
        ): NetworkResult<BookAgainPageDto> = safeApiCall { api.page(gigId, price) }

        open suspend fun list(): NetworkResult<VisitRequestListDto> = safeApiCall { api.list() }

        open suspend fun request(id: String): NetworkResult<VisitRequestReplyDto> = safeApiCall { api.request(id) }

        open suspend fun ask(
            gigId: String,
            body: VisitAskBody,
        ): VisitWent = went(adultAsk.asking { safeApiCall { api.ask(gigId, body) } })

        open suspend fun answer(
            id: String,
            body: VisitAnswerBody,
        ): VisitWent = went(adultAsk.asking { safeApiCall { api.answer(id, body) } })

        private fun went(result: NetworkResult<VisitRequestReplyDto>): VisitWent =
            when (result) {
                is NetworkResult.Success -> VisitWent.Done(result.data.request)
                is NetworkResult.Failure -> refused(result.error)
            }

        private fun refused(error: NetworkError): VisitWent {
            val body = error.body()
            val json = body?.let { runCatching { JSONObject(it) }.getOrNull() }
            val waiting = json?.optString("request_id")?.takeIf { it.isNotBlank() }
            if (error.serverCode == ALREADY_ASKED && waiting != null) return VisitWent.Waiting(waiting)
            val words =
                when (error) {
                    is NetworkError.ClientError -> error.message
                    is NetworkError.Forbidden -> error.message
                    is NetworkError.Server -> json?.optString("error")?.takeIf { it.isNotBlank() && ' ' in it }
                    else -> null
                }
            return VisitWent.Refused(
                words,
                error.serverCode,
                // A refused answer brings the request as it stands now.
                body?.takeIf { json?.has("request") == true }?.let(::newest),
                isGone = error == NetworkError.NotFound,
                isOffline = error is NetworkError.Transport && error.cause.isOffline(),
            )
        }

        private fun newest(body: String): VisitRequestDto? =
            runCatching { moshi.adapter(VisitRequestReplyDto::class.java).fromJson(body)?.request }.getOrNull()

        private fun NetworkError.body(): String? =
            when (this) {
                is NetworkError.ClientError -> body
                is NetworkError.Server -> body
                else -> null
            }

        /** It never left the phone. */
        private fun Throwable?.isOffline(): Boolean = this is java.net.UnknownHostException || this is java.net.ConnectException

        private companion object {
            const val ALREADY_ASKED = "ALREADY_ASKED"
        }
    }
