package app.pantopus.android.data.businesses

import android.os.SystemClock
import app.pantopus.android.data.api.models.businessquotes.BusinessQuotePreviewDto
import app.pantopus.android.data.api.models.businessquotes.SentBusinessQuoteDto
import app.pantopus.android.data.api.models.localrequests.LocalRequestDto
import app.pantopus.android.data.api.models.localrequests.LocalRequestListDto
import app.pantopus.android.data.api.models.localrequests.LocalRequestQuote
import app.pantopus.android.data.api.models.localrequests.LocalRequestQuotePreview
import app.pantopus.android.data.api.models.localrequests.LocalRequestSettingsDto
import app.pantopus.android.data.api.models.localrequests.PassLocalRequest
import app.pantopus.android.data.api.models.localrequests.PassedLocalRequest
import app.pantopus.android.data.api.models.localrequests.PauseLocalRequests
import app.pantopus.android.data.api.models.localrequests.SaveLocalRequestSettings
import app.pantopus.android.data.api.net.NetworkResult
import app.pantopus.android.data.api.net.safeApiCall
import app.pantopus.android.data.api.services.LocalRequestsApi
import app.pantopus.android.data.auth.AuthRepository
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.combine
import kotlinx.coroutines.flow.distinctUntilChanged
import javax.inject.Inject
import javax.inject.Singleton

/**
 * Local requests sit behind one server switch, `business_task_leads`: off, on for chosen accounts, or on for everyone. Off, or
 * while it isn't known, nothing of it is drawn. The switch is read when a place that says something about it comes up.
 */
@Singleton
open class LocalRequestsRepository
    @Inject
    constructor(
        private val api: LocalRequestsApi,
        private val auth: AuthRepository,
    ) {
        /** What the list of quotes says once the page that did it is gone. */
        data class Said(
            val words: String,
            val good: Boolean,
        )

        /** The account it is on for, as last read. */
        private val onFor = MutableStateFlow<String?>(null)
        private var checked: Pair<String, Long>? = null

        /** The list as last read, for its request's own page: for whom, which business, and the requests. */
        private var shown: Triple<String, String, List<LocalRequestDto>>? = null
        private var said: Pair<String, Said>? = null

        /** On for the signed-in account. */
        val on: Flow<Boolean> = combine(onFor, auth.state) { whom, state -> whom != null && whom == idIn(state) }.distinctUntilChanged()

        /** Reads the switch, unless it was just read; a failed read keeps the last answer. */
        open suspend fun isOn(): Boolean {
            val account = idIn(auth.state.value) ?: return false
            val fresh = checked?.let { (whom, at) -> whom == account && SystemClock.elapsedRealtime() - at < RECHECK_AFTER_MS } == true
            if (!fresh) {
                val answer = (safeApiCall { api.flag() } as? NetworkResult.Success)?.data?.enabled
                // Another account signed in meanwhile: this answer isn't theirs.
                if (account != idIn(auth.state.value)) return false
                if (answer != null) {
                    checked = account to SystemClock.elapsedRealtime()
                    onFor.value = account.takeIf { answer }
                }
            }
            return onFor.value == account
        }

        open suspend fun settings(businessId: String): NetworkResult<LocalRequestSettingsDto> = safeApiCall { api.settings(businessId) }

        open suspend fun save(
            businessId: String,
            body: SaveLocalRequestSettings,
        ): NetworkResult<LocalRequestSettingsDto> = safeApiCall { api.save(businessId, body) }

        open suspend fun pause(
            businessId: String,
            body: PauseLocalRequests,
        ): NetworkResult<LocalRequestSettingsDto> = safeApiCall { api.pause(businessId, body) }

        open suspend fun open(businessId: String): NetworkResult<LocalRequestListDto> {
            val account = idIn(auth.state.value)
            val result = safeApiCall { api.open(businessId) }
            if (result is NetworkResult.Success && account != null) shown = Triple(account, businessId, result.data.leads)
            return result
        }

        /** One of them: as the list had it, or read again after the app was closed. Null when it isn't open to them any more. */
        open suspend fun lead(
            businessId: String,
            gigId: String,
        ): NetworkResult<LocalRequestDto?> {
            val account = idIn(auth.state.value)
            val known = shown?.takeIf { it.first == account && it.second == businessId }?.third?.firstOrNull { it.id == gigId }
            if (known != null) return NetworkResult.Success(known)
            return when (val result = open(businessId)) {
                is NetworkResult.Success -> NetworkResult.Success(result.data.leads.firstOrNull { it.id == gigId })
                is NetworkResult.Failure -> result
            }
        }

        open suspend fun preview(
            businessId: String,
            gigId: String,
            body: LocalRequestQuotePreview,
        ): NetworkResult<BusinessQuotePreviewDto> = safeApiCall { api.preview(businessId, gigId, body) }

        /** The server keeps one quote for a business and a task: a lost answer, sent again, answers the same one. */
        open suspend fun quote(
            businessId: String,
            gigId: String,
            body: LocalRequestQuote,
        ): NetworkResult<SentBusinessQuoteDto> = safeApiCall { api.quote(businessId, gigId, body) }

        open suspend fun pass(
            businessId: String,
            gigId: String,
            reason: String?,
        ): NetworkResult<PassedLocalRequest> = safeApiCall { api.pass(businessId, gigId, PassLocalRequest(reason)) }

        /** For the business's list, which says it when it comes back. */
        fun say(
            businessId: String,
            words: Said,
        ) {
            said = businessId to words
        }

        /** Said once. */
        fun takeSaid(businessId: String): Said? {
            val kept = said?.takeIf { it.first == businessId } ?: return null
            said = null
            return kept.second
        }

        private fun idIn(state: AuthRepository.State): String? = (state as? AuthRepository.State.SignedIn)?.user?.id

        private companion object {
            /** Checks closer together than this reuse the last answer. */
            const val RECHECK_AFTER_MS = 30_000L
        }
    }
