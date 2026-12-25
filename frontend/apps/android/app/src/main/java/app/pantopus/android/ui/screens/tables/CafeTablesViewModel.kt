package app.pantopus.android.ui.screens.tables

import android.os.SystemClock
import androidx.lifecycle.SavedStateHandle
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import app.pantopus.android.data.api.models.tables.CafeAnswerRequest
import app.pantopus.android.data.api.models.tables.CafeTableDto
import app.pantopus.android.data.api.net.NetworkResult
import app.pantopus.android.data.network.NetworkMonitor
import app.pantopus.android.data.tables.TableRequestsRepository
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.Job
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import java.time.Instant
import java.time.LocalDateTime
import java.time.LocalTime
import java.time.ZoneId
import java.time.temporal.ChronoUnit
import javax.inject.Inject

const val CAFE_ID_KEY = "businessId"
const val CAFE_REQUEST_KEY = "tableRequestId"

/** What the café is about to say to one request: another time, and until when it holds the table. */
data class CafeDraft(
    /** "Offer another time" is open. */
    val offers: Boolean = false,
    /** On the day they asked for, by the café's clock. */
    val time: LocalTime? = null,
    /** Their own end of the hold, once they have changed it. */
    val until: LocalDateTime? = null,
)

data class CafeTablesUi(
    val requests: List<CafeTableDto>? = null,
    /** What was just answered may leave the list: kept here, so the page can still say what happened. */
    val answered: CafeTableDto? = null,
    val reading: Boolean = false,
    val failed: Boolean = false,
    /** The person's role can't open these. */
    val isRefused: Boolean = false,
    val draft: CafeDraft = CafeDraft(),
    val busy: String? = null,
    val problem: String? = null,
) {
    /** The café has several places, so each request names its own. */
    val showsPlaces: Boolean get() = requests.orEmpty().mapNotNull { it.place }.distinct().size > 1

    fun one(id: String): CafeTableDto? = requests?.firstOrNull { it.id == id } ?: answered?.takeIf { it.id == id }
}

/** Two times the café works with, and whether they can be said. */
data class CafeTimes(
    val zone: ZoneId,
    /** The table they would offer; null while none is chosen, or the one that was asked for. */
    val offered: Instant?,
    val until: Instant?,
    val offerFits: Boolean,
    val untilFits: Boolean,
    /** The hold's end as the server proposed it: its own words fit. */
    val isProposed: Boolean,
)

internal fun CafeTableDto.times(
    draft: CafeDraft,
    now: Instant = Instant.now(),
): CafeTimes? {
    val zone = runCatching { ZoneId.of(timeZone) }.getOrNull() ?: return null
    val asked = instantOf(at) ?: return null
    val offered = draft.time?.takeIf { draft.offers }?.let { asked.atZone(zone).toLocalDate().atTime(it).atZone(zone).toInstant() }
    val table = offered ?: asked
    val server = instantOf(holdUntil)
    // For an earlier time than they asked for, a hold that would end after it ends with it.
    val proposed = if (server != null && server.isAfter(table)) table else server
    val until = draft.until?.atZone(zone)?.toInstant() ?: proposed
    // A minute's grace, for the time it takes to read and press.
    val soonest = now.plus(1, ChronoUnit.HOURS)
    return CafeTimes(
        zone = zone,
        offered = offered,
        until = until,
        offerFits = offered != null && offered.isAfter(soonest) && offered != asked,
        untilFits = until != null && !until.isBefore(soonest.minus(1, ChronoUnit.MINUTES)) && !until.isAfter(table),
        isProposed = draft.until == null && proposed == server,
    )
}

/** A café's table requests, in Business Mode (contract 15, section 6.4), for whoever on its team may answer. */
@HiltViewModel
class CafeTablesViewModel
    @Inject
    constructor(
        private val tables: TableRequestsRepository,
        network: NetworkMonitor,
        saved: SavedStateHandle,
    ) : ViewModel() {
        private val businessId = saved.get<String>(CAFE_ID_KEY).orEmpty()
        val requestId: String? = saved.get<String>(CAFE_REQUEST_KEY)?.takeIf { it.isNotBlank() }
        val online: StateFlow<Boolean> = network.isOnline
        private val _ui = MutableStateFlow(CafeTablesUi())
        val ui: StateFlow<CafeTablesUi> = _ui.asStateFlow()
        private var reading: Job? = null
        private var changedAt = 0L

        fun justChanged(): Boolean = SystemClock.uptimeMillis() - changedAt < REST_MS

        private fun changed() {
            changedAt = SystemClock.uptimeMillis()
        }

        fun read() {
            if (reading?.isActive == true || _ui.value.busy != null) return
            _ui.update { it.copy(reading = true) }
            reading =
                viewModelScope.launch {
                    when (val result = tables.cafeTables(businessId)) {
                        is NetworkResult.Success ->
                            _ui.update { it.copy(requests = result.data, reading = false, failed = false, isRefused = false) }
                        is NetworkResult.Failure ->
                            _ui.update { it.copy(reading = false, failed = true, isRefused = result.error.code in REFUSED) }
                    }
                }
        }

        fun offer(open: Boolean) {
            changed()
            _ui.update { it.copy(draft = CafeDraft(offers = open), problem = null) }
        }

        fun offerAt(time: LocalTime) = _ui.update { it.copy(draft = it.draft.copy(time = time), problem = null) }

        fun holdUntil(until: LocalDateTime) = _ui.update { it.copy(draft = it.draft.copy(until = until), problem = null) }

        /** [button]: the one pressed, which shows it is at work. */
        fun answer(
            request: CafeTableDto,
            button: String,
            answer: CafeAnswerRequest,
        ) {
            if (_ui.value.busy != null || !online.value) return
            reading?.cancel()
            _ui.update { it.copy(busy = button, problem = null, reading = false) }
            viewModelScope.launch {
                val moved = tables.answer(businessId, request, answer)
                changed()
                _ui.update { ui ->
                    val now = moved.request
                    // Gone from the café's list: what was said is still told on this page.
                    val left = moved.isGone && moved.problem == null
                    val list = ui.requests.orEmpty()
                    ui.copy(
                        busy = null,
                        problem = moved.problem,
                        // Also once a colleague was faster: there is nothing left to offer another time for.
                        draft = if (moved.problem == null || (now != null && now.state != request.state)) CafeDraft() else ui.draft,
                        answered = if (left) request.answeredNo(moved.note) else now ?: ui.answered,
                        requests =
                            when {
                                now != null -> list.map { if (it.id == now.id) now else it }
                                left -> list.filterNot { it.id == request.id }
                                else -> ui.requests
                            },
                    )
                }
                read()
            }
        }

        private fun CafeTableDto.answeredNo(told: String?) =
            copy(
                state = "said_no",
                title = title.removeSuffix("?"),
                // Told, which isn't known: the notice may not have been seen yet.
                note = told ?: "$firstName was told that you can't",
                answerLine = null,
                nothingLine = null,
                actions = emptyList(),
                stopLine = null,
            )

        private companion object {
            const val REST_MS = 500L
            val REFUSED = setOf(403, 404)
        }
    }
