package app.pantopus.android.ui.screens.scheduling.bookings.moveday

import androidx.lifecycle.SavedStateHandle
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import app.pantopus.android.data.api.models.scheduling.DayVisitDto
import app.pantopus.android.data.api.models.scheduling.SlotDto
import app.pantopus.android.data.api.models.scheduling.SuggestedTimeDto
import app.pantopus.android.data.api.net.NetworkError
import app.pantopus.android.data.api.net.NetworkResult
import app.pantopus.android.data.scheduling.BookingDayRepository
import app.pantopus.android.data.scheduling.SchedulingOwner
import app.pantopus.android.data.scheduling.SchedulingRepository
import app.pantopus.android.ui.screens.scheduling._shared.SchedulingRoutes
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.Job
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import java.time.Instant
import java.time.LocalDate
import java.time.ZoneId
import java.time.temporal.ChronoUnit
import javax.inject.Inject

/**
 * A day whose visits can't happen (the weather, somebody ill). The business picks the visits, sees a new time for each, and
 * each customer is asked about their own. A visit stays where it is until its customer says yes; the same page then shows who
 * answered. Asking is one request per visit: the same one again asks nobody twice. Mirrors iOS `MoveDayModel`.
 */
@HiltViewModel
internal class MoveDayViewModel
    @Inject
    constructor(
        private val repo: BookingDayRepository,
        private val scheduling: SchedulingRepository,
        private val saved: SavedStateHandle,
    ) : ViewModel() {
        val businessId: String = saved.get<String>(SchedulingRoutes.ARG_OWNER_ID).orEmpty()

        private val _ui = MutableStateFlow(MoveDayUi(day = savedDay()))
        val ui: StateFlow<MoveDayUi> = _ui.asStateFlow()

        private var isOn = false
        private var reading: Job? = null
        private var pickingJob: Job? = null

        /** The page came up, or came back: somebody may have answered meanwhile. */
        fun load() {
            if (_ui.value.busy) return
            reading?.cancel()
            reading =
                viewModelScope.launch {
                    if (!isOn) {
                        _ui.update { if (it.phase == MoveDayPhase.Failed) it.copy(phase = MoveDayPhase.Loading) else it }
                        val answer = repo.isOn()
                        isOn = answer == true
                        if (!isOn) {
                            _ui.update { it.copy(phase = if (answer == null) MoveDayPhase.Failed else MoveDayPhase.Unavailable) }
                            return@launch
                        }
                    }
                    read()
                }
        }

        /** The day again. A failed read keeps what is on the page. */
        private suspend fun read() {
            _ui.update { if (it.phase == MoveDayPhase.Loaded) it else it.copy(phase = MoveDayPhase.Loading) }
            val day = _ui.value.day
            when (val answer = repo.day(businessId, day)) {
                is NetworkResult.Success ->
                    _ui.update { now ->
                        if (now.day != day) return@update now
                        val next = now.copy(phase = MoveDayPhase.Loaded, visits = answer.data.visits)
                        if (next.times != null && next.chosen.isEmpty() && next.asking == null) next.startOver() else next
                    }
                is NetworkResult.Failure ->
                    _ui.update { now ->
                        when {
                            now.day != day || now.phase == MoveDayPhase.Loaded -> now
                            answer.error.code == FORBIDDEN -> now.copy(phase = MoveDayPhase.NotMine)
                            else -> now.copy(phase = MoveDayPhase.Failed)
                        }
                    }
            }
        }

        fun show(day: LocalDate) {
            if (_ui.value.busy || day == _ui.value.day) return
            saved[DAY] = day.toString()
            _ui.value = MoveDayUi(day = day)
            load()
        }

        fun toggle(visit: DayVisitDto) =
            _ui.update { now ->
                if (now.busy) return@update now
                val next = now.copy(picked = if (visit.id in now.picked) now.picked - visit.id else now.picked + visit.id)
                if (next.times != null && next.chosen.isEmpty()) next.startOver() else next
            }

        fun chooseAll() =
            _ui.update { now -> if (now.busy) now else now.copy(picked = now.open.take(MoveDayUi.MOST).map { it.id }.toSet()) }

        fun startOver() = _ui.update { if (it.busy) it else it.startOver() }

        fun find() {
            val now = _ui.value
            if (!now.canFind) return
            reading?.cancel()
            _ui.update { it.copy(finding = true, problem = null, refused = emptyMap()) }
            viewModelScope.launch {
                val answer = repo.newTimes(businessId, now.day, now.chosen)
                _ui.update { page ->
                    when (answer) {
                        is NetworkResult.Success -> page.copy(finding = false, times = answer.data.visits.associateBy { it.id })
                        is NetworkResult.Failure -> page.copy(finding = false, problem = answer.error.message)
                    }
                }
            }
        }

        // ─── Another time by hand ────────────────────────────────────

        fun pick(visit: DayVisitDto) {
            if (_ui.value.busy) return
            _ui.update { it.copy(picking = PickingTime(visit, shown = it.times?.get(visit.id)?.newStartAt)) }
            pickingJob?.cancel()
            pickingJob =
                viewModelScope.launch {
                    val now = Instant.now()
                    // Up to two months on, or past the time it has now.
                    val shown = VisitTime.instant(_ui.value.picking?.shown ?: visit.startAt)?.takeIf { it > now } ?: now
                    val answer =
                        scheduling.getBookingAvailableSlots(
                            SchedulingOwner.Business(businessId),
                            visit.id,
                            from = now.toString(),
                            to = shown.plus(DAYS_SHOWN, ChronoUnit.DAYS).toString(),
                            tz = ZoneId.systemDefault().id,
                        )
                    _ui.update { page ->
                        val sheet = page.picking?.takeIf { it.visit.id == visit.id } ?: return@update page
                        page.copy(
                            picking =
                                when (answer) {
                                    is NetworkResult.Success -> sheet.copy(loading = false, slots = answer.data.slots)
                                    is NetworkResult.Failure -> sheet.copy(loading = false, problem = answer.error.message)
                                },
                        )
                    }
                }
        }

        fun closePicker() {
            pickingJob?.cancel()
            _ui.update { it.copy(picking = null) }
        }

        fun take(slot: SlotDto) =
            _ui.update { now ->
                val visit = now.picking?.visit
                val times = now.times
                if (visit == null || times == null) return@update now.copy(picking = null)
                val time = SuggestedTimeDto(visit.id, visit.startAt, newStartAt = slot.start, newEndAt = slot.end, canAsk = true)
                now.copy(times = times + (visit.id to time), picking = null)
            }

        // ─── Asking ──────────────────────────────────────────────────

        fun askAll() {
            val page = _ui.value
            val asked = page.ready.mapNotNull { visit -> page.times?.get(visit.id)?.newStartAt?.let { visit to it } }
            if (!page.canAsk || asked.isEmpty()) return
            reading?.cancel()
            _ui.update { it.copy(asking = Asking(asked.first().first.id, 1, asked.size)) }
            viewModelScope.launch {
                val failed = mutableMapOf<String, String>()
                asked.forEachIndexed { index, (visit, startAt) ->
                    _ui.update { it.copy(asking = Asking(visit.id, index + 1, asked.size)) }
                    ask(visit, startAt)?.let { failed[visit.id] = it }
                }
                read()
                // Only an answer was lost: the visit itself says that its customer was asked.
                val now = _ui.value.visits.associateBy { it.id }
                asked.forEach { (visit, startAt) ->
                    val stands = now[visit.id]?.asked?.takeIf { it.state == "asked" }
                    if (stands != null && VisitTime.instant(stands.to) == VisitTime.instant(startAt)) failed -= visit.id
                }
                _ui.update { it.startOver().copy(asking = null, refused = failed, picked = failed.keys.toSet()) }
            }
        }

        /** The question never reached its customer: the same one once more. */
        fun sendAgain(visit: DayVisitDto) {
            val asked = visit.asked ?: return
            if (_ui.value.busy) return
            reading?.cancel()
            _ui.update { it.copy(asking = Asking(visit.id, 1, 1)) }
            viewModelScope.launch {
                val why = ask(visit, asked.to)
                read()
                _ui.update { it.copy(asking = null, refused = if (why == null) it.refused - visit.id else it.refused + (visit.id to why)) }
            }
        }

        /** Asks one customer. Null when they were asked; the reason when they weren't, or when that isn't known. */
        private suspend fun ask(
            visit: DayVisitDto,
            startAt: String,
        ): String? =
            when (val answer = repo.ask(businessId, visit, startAt)) {
                is NetworkResult.Success -> null
                is NetworkResult.Failure -> if (answer.error.isAnswer) answer.error.message else LOST_ANSWER
            }

        /** The server said no. Anything else leaves open whether the question went out. */
        private val NetworkError.isAnswer: Boolean get() = code in REFUSALS && code != TIMED_OUT

        private fun savedDay(): LocalDate =
            saved.get<String>(DAY)?.let { runCatching { LocalDate.parse(it) }.getOrNull() } ?: LocalDate.now()

        private companion object {
            const val DAY = "moveDay"
            const val FORBIDDEN = 403
            const val TIMED_OUT = 408
            const val DAYS_SHOWN = 60L
            val REFUSALS = 400..499
            const val LOST_ANSWER =
                "We couldn’t tell if the question was sent. Asking again with the same time doesn’t send it twice."
        }
    }
