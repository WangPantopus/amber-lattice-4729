package app.pantopus.android.ui.screens.gigs.again

import androidx.lifecycle.SavedStateHandle
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import app.pantopus.android.data.api.models.gigs.VisitAnswerBody
import app.pantopus.android.data.api.models.gigs.VisitCardDto
import app.pantopus.android.data.api.models.gigs.VisitRequestDto
import app.pantopus.android.data.api.models.gigs.VisitTermsDto
import app.pantopus.android.data.api.net.NetworkError
import app.pantopus.android.data.api.net.NetworkResult
import app.pantopus.android.data.gigs.VisitRequestRepository
import app.pantopus.android.data.gigs.VisitWent
import app.pantopus.android.data.network.NetworkMonitor
import app.pantopus.android.ui.screens.gigs.gigInstant
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import java.time.Duration
import java.time.Instant
import javax.inject.Inject

/** What one of the two can answer. */
enum class VisitAnswer(val wire: String) {
    Yes("yes"),
    No("no"),
    Suggest("suggest"),
    TakeBack("take_back"),
    Pay("pay"),
}

/** The helper's two longer answers and the poster's choice of a card, each in a sheet. */
enum class VisitSheet { Decline, Change, Card }

data class VisitRequestUi(
    val request: VisitRequestDto? = null,
    val loading: Boolean = true,
    val failed: Boolean = false,
    val gone: Boolean = false,
    /** The last read failed: what stands here may have changed. */
    val stale: Boolean = false,
    val busy: VisitAnswer? = null,
    /** Why the last answer didn't go. */
    val refusal: String? = null,
    val sheet: VisitSheet? = null,
    /** Another card than the one the poster chose when they asked. */
    val chosen: VisitCardDto? = null,
) {
    /**
     * The card that pays. Another one that was chosen here counts only until the yes it is chosen for: from then on, also when
     * that yes came from another device, it is the request's own.
     */
    val card: VisitCardDto? get() = chosen?.takeIf { can(VisitAnswer.Yes) && !can(VisitAnswer.Pay) } ?: request?.card

    /** What can be done comes from the server alone. */
    fun can(answer: VisitAnswer): Boolean = request?.isKnown == true && answer.wire in request.can
}

/** It may have arrived all the same, and nothing came back of how the request stands now. */
private val VisitWent.Refused.isUnclear: Boolean get() = request == null && !isGone && !isOffline

/** One private request, for the one of its two people who is signed in. Every answer names the version that was read. */
@HiltViewModel
class VisitRequestViewModel
    @Inject
    constructor(
        private val visits: VisitRequestRepository,
        network: NetworkMonitor,
        saved: SavedStateHandle,
    ) : ViewModel() {
        private val id: String = checkNotNull(saved[REQUEST_KEY])
        val online: StateFlow<Boolean> = network.isOnline

        private val _ui = MutableStateFlow(VisitRequestUi())
        val ui: StateFlow<VisitRequestUi> = _ui.asStateFlow()

        private var reading: Job? = null
        private var timeIsUp: Job? = null

        fun load() {
            // An answer on its way knows more than a read beside it.
            if (_ui.value.busy != null) return
            reading?.cancel()
            _ui.update { it.copy(loading = true) }
            reading =
                viewModelScope.launch {
                    when (val result = visits.request(id)) {
                        is NetworkResult.Success -> {
                            val newest = result.data.request
                            // It went on meanwhile: why an answer didn't go is no longer so.
                            _ui.update {
                                val same = newest.version == it.request?.version && newest.state == it.request.state
                                // So is the choice of a card for it.
                                val sheet = it.sheet.takeIf { open -> open != VisitSheet.Card }
                                if (same) it else it.copy(refusal = null, sheet = sheet)
                            }
                            show(newest)
                        }
                        is NetworkResult.Failure ->
                            if (result.error == NetworkError.NotFound) {
                                lose()
                            } else {
                                _ui.update { it.copy(loading = false, failed = it.request == null, stale = it.request != null) }
                            }
                    }
                }
        }

        fun open(sheet: VisitSheet?) = _ui.update { it.copy(sheet = sheet, refusal = null) }

        fun choose(card: VisitCardDto) = _ui.update { it.copy(chosen = card, sheet = null, refusal = null) }

        /** [card]: the one the poster's yes to a price is for. */
        fun send(
            answer: VisitAnswer,
            reason: String? = null,
            note: String = "",
            change: VisitTermsDto? = null,
            card: String? = null,
        ) {
            val now = _ui.value
            val request = now.request
            if (now.busy != null || request == null || !now.can(answer)) return
            reading?.cancel()
            _ui.update { it.copy(busy = answer, refusal = null, loading = false) }
            val body =
                VisitAnswerBody(
                    version = request.version,
                    answer = answer.wire,
                    reason = reason,
                    note = note.trim().ifEmpty { null },
                    start = change?.start,
                    minutes = change?.minutes,
                    price = change?.price,
                    cardId = card,
                )
            viewModelScope.launch {
                val went = visits.answer(id, body)
                when (went) {
                    is VisitWent.Done -> {
                        show(went.request)
                        _ui.update { it.copy(sheet = null, chosen = null) }
                    }
                    is VisitWent.Waiting -> Unit
                    is VisitWent.Refused -> {
                        went.request?.let(::show)
                        // Because of the card: another one is chosen next.
                        val wantsCard = !request.isHelpers && VisitMoneyWords.isAboutCard(went.code)
                        if (went.isGone) {
                            lose()
                        } else {
                            _ui.update { it.copy(refusal = VisitWords.refusal(went), sheet = if (wantsCard) VisitSheet.Card else it.sheet) }
                        }
                    }
                }
                _ui.update { it.copy(busy = null) }
                // The bank may have been asked, and only the answer got lost: what stands now says it.
                val isMoneys = answer == VisitAnswer.Yes || answer == VisitAnswer.Pay
                if (isMoneys && (went as? VisitWent.Refused)?.isUnclear == true) load()
            }
        }

        private fun lose() = _ui.update { VisitRequestUi(loading = false, gone = true) }

        private fun show(newest: VisitRequestDto) {
            _ui.update { it.copy(request = newest, loading = false, failed = false, gone = false, stale = false) }
            readWhenTimeIsUp(newest)
        }

        /** Its time runs out while the page is open: what that came to is read then. */
        private fun readWhenTimeIsUp(request: VisitRequestDto) {
            timeIsUp?.cancel()
            val until = gigInstant(request.answerBy)?.takeIf { request.isWaiting } ?: return
            val left = Duration.between(Instant.now(), until)
            if (left.isNegative || left > LONGEST_WAIT) return
            timeIsUp =
                viewModelScope.launch {
                    delay(left.toMillis() + A_SECOND)
                    load()
                }
        }

        companion object {
            const val REQUEST_KEY = "requestId"
            private const val A_SECOND = 1000L
            private val LONGEST_WAIT: Duration = Duration.ofDays(2)
        }
    }
