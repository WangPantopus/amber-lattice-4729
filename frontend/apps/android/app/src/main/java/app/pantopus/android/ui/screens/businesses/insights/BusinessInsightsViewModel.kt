@file:Suppress("PackageNaming")

package app.pantopus.android.ui.screens.businesses.insights

import androidx.lifecycle.SavedStateHandle
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import app.pantopus.android.data.api.models.businesses.BusinessInsightsResponse
import app.pantopus.android.data.api.net.NetworkError
import app.pantopus.android.data.api.net.NetworkResult
import app.pantopus.android.data.businesses.BusinessesRepository
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.Job
import kotlinx.coroutines.async
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch
import javax.inject.Inject

/** Nav-arg key for the business (the owner dashboard's own, so the Insights frame reads the same entry). */
const val BUSINESS_INSIGHTS_BUSINESS_ID_KEY = "businessId"

sealed interface BusinessInsightsUiState {
    data object Loading : BusinessInsightsUiState

    data class Loaded(
        val report: InsightsReport,
        /** When this answer was read on the device (ms), for the "Updated" line. */
        val readAtMillis: Long,
    ) : BusinessInsightsUiState

    /** [refused]: the server said this person may not see insights. */
    data class Error(
        val message: String,
        val refused: Boolean = false,
    ) : BusinessInsightsUiState
}

/**
 * Wave F §5.2 — the Business Insights screen. One `GET /:businessId/insights?period=` per period, its sections
 * computed in parallel on the server; each answer is kept here per period, so switching back to a period is instant
 * (a kept answer older than [STALE_MS] is shown at once and read again behind it). Pull-to-refresh asks the server to
 * skip its 60-second cache (`refresh=1`). The business's username (for "Share your page link") is read alongside the
 * first answer, and Local Potential falls back to its own endpoint when the answer's section came back empty.
 * Nothing runs on the main thread but state updates.
 */
@HiltViewModel
class BusinessInsightsViewModel
    @Inject
    constructor(
        private val businesses: BusinessesRepository,
        savedStateHandle: SavedStateHandle,
    ) : ViewModel() {
        private val businessId: String = savedStateHandle.get<String>(BUSINESS_INSIGHTS_BUSINESS_ID_KEY).orEmpty()

        private val _period = MutableStateFlow(InsightsPeriod.Month)
        val period: StateFlow<InsightsPeriod> = _period.asStateFlow()

        private val _state = MutableStateFlow<BusinessInsightsUiState>(BusinessInsightsUiState.Loading)
        val state: StateFlow<BusinessInsightsUiState> = _state.asStateFlow()

        private val _refreshing = MutableStateFlow(false)
        val refreshing: StateFlow<Boolean> = _refreshing.asStateFlow()

        /** The Local Potential radius the owner picked; null follows the server's default. */
        private val _radius = MutableStateFlow<Int?>(null)
        val radius: StateFlow<Int?> = _radius.asStateFlow()

        /** The business's public username, for its page link; null until read (or for a draft without one). */
        private val _username = MutableStateFlow<String?>(null)
        val username: StateFlow<String?> = _username.asStateFlow()

        private class Kept(
            val response: BusinessInsightsResponse,
            val readAtMillis: Long,
        )

        private val kept = HashMap<InsightsPeriod, Kept>()
        private var loadJob: Job? = null
        private var started = false

        fun load() {
            if (started) {
                // Back on the screen: an answer older than the server's cache is read again behind what it shows.
                val have = kept[_period.value]
                if (have == null || now() - have.readAtMillis > STALE_MS) {
                    launchRead(_period.value, refresh = false, showLoading = have == null)
                }
                return
            }
            started = true
            viewModelScope.launch {
                coroutineScope {
                    val name = async { (businesses.business(businessId) as? NetworkResult.Success)?.data?.business?.username }
                    read(_period.value, refresh = false, showLoading = true)
                    _username.value = name.await()?.takeIf { it.isNotBlank() }
                }
            }
        }

        fun selectPeriod(next: InsightsPeriod) {
            if (_period.value == next) return
            _period.value = next
            val have = kept[next]
            if (have != null) {
                _state.value = BusinessInsightsUiState.Loaded(InsightsReport(next, have.response), have.readAtMillis)
                if (now() - have.readAtMillis > STALE_MS) launchRead(next, refresh = false, showLoading = false)
            } else {
                launchRead(next, refresh = false, showLoading = true)
            }
        }

        fun selectRadius(miles: Int) {
            _radius.value = miles
        }

        /** Pull-to-refresh: this period skips the server's cache; the other periods are read again when next shown. */
        fun refresh() {
            val current = _period.value
            kept.keys.filter { it != current }.forEach { other -> kept[other]?.let { kept[other] = Kept(it.response, 0L) } }
            _refreshing.value = true
            launchRead(current, refresh = true, showLoading = _state.value !is BusinessInsightsUiState.Loaded)
        }

        /** The error state's Try again. */
        fun retry() = launchRead(_period.value, refresh = false, showLoading = true)

        private fun launchRead(
            period: InsightsPeriod,
            refresh: Boolean,
            showLoading: Boolean,
        ) {
            loadJob?.cancel()
            loadJob = viewModelScope.launch { read(period, refresh, showLoading) }
        }

        private suspend fun read(
            period: InsightsPeriod,
            refresh: Boolean,
            showLoading: Boolean,
        ) {
            if (showLoading) _state.value = BusinessInsightsUiState.Loading
            val result = businesses.insights(businessId, period.key, refresh)
            _refreshing.value = false
            when (result) {
                is NetworkResult.Success -> {
                    val response = withLocalPotential(result.data)
                    val at = now()
                    kept[period] = Kept(response, at)
                    if (_period.value == period) _state.value = BusinessInsightsUiState.Loaded(InsightsReport(period, response), at)
                }
                is NetworkResult.Failure -> {
                    if (_period.value != period) return
                    // A read behind a shown answer keeps that answer; only a first read shows the error.
                    if (_state.value is BusinessInsightsUiState.Loaded && !showLoading) return
                    _state.value =
                        when (result.error) {
                            is NetworkError.Forbidden ->
                                BusinessInsightsUiState.Error("You don't have permission to see this business's insights.", refused = true)
                            is NetworkError.Transport ->
                                BusinessInsightsUiState.Error("You're offline. Your insights will load when you're back.")
                            else -> BusinessInsightsUiState.Error("Couldn't load your insights. Please try again.")
                        }
                }
            }
        }

        /** A v2 answer whose Local Potential section timed out gets it from `GET /:businessId/local-potential`. */
        private suspend fun withLocalPotential(response: BusinessInsightsResponse): BusinessInsightsResponse {
            if (!response.isV2 || response.localPotential != null) return response
            val potential = (businesses.localPotential(businessId) as? NetworkResult.Success)?.data ?: return response
            return response.copy(localPotential = potential)
        }

        private fun now(): Long = System.currentTimeMillis()

        private companion object {
            /** The server keeps an answer 60 seconds; a kept answer older than that is read again when shown. */
            const val STALE_MS = 60_000L
        }
    }
